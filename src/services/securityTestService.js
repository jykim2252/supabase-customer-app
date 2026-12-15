import { supabase } from '../lib/supabaseClient'

/**
 * 보안 시험 대상 테이블 정의 (읽기 전용 건수 조회 대상)
 */
export const TARGET_TABLES = [
  { name: 'customers_practice', label: '고객 테이블' },
  { name: 'products_practice', label: '상품 테이블' },
  { name: 'orders_practice', label: '주문 테이블' },
]

/**
 * 보안 시험 합격 기준 (예상 결과 참고용 - 실제 API 응답과 별도로 표시)
 */
export const EXPECTED_CRITERIA = [
  {
    id: 'anonymous',
    scenario: '1. 비로그인 사용자',
    customers: '접근 차단',
    products: '접근 차단',
    orders: '접근 차단',
    expectedOutcome: '세 테이블 모두 접근 차단',
  },
  {
    id: 'authorized',
    scenario: '2. 지정 인증 사용자',
    customers: '4건',
    products: '5건',
    orders: '3건',
    expectedOutcome: '고객 4건 · 상품 5건 · 주문 3건 조회',
  },
  {
    id: 'unauthorized',
    scenario: '3. 미허용 인증 사용자',
    customers: '0건',
    products: '0건',
    orders: '0건',
    expectedOutcome: '세 테이블 모두 0건 조회',
  },
  {
    id: 'logged_out',
    scenario: '4. 로그아웃 이후',
    customers: '접근 차단',
    products: '접근 차단',
    orders: '접근 차단',
    expectedOutcome: '세 테이블 모두 접근 차단',
  },
]

/**
 * 단일 테이블에 대해 실제 Supabase HEAD 건수 조회를 수행하고 응답을 정규화한다.
 *
 * @param {{ name: string, label: string }} table 조회 대상 테이블 정보
 * @returns {Promise<object>} 실제 API 응답 기반 테이블 시험 결과
 */
async function fetchTableCountResult(table) {
  try {
    const { count, error, status, statusText } = await supabase
      .from(table.name)
      .select('*', { count: 'exact', head: true })

    const hasHttpError = typeof status === 'number' && status >= 400
    const rawErrorCode =
      error && typeof error.code === 'string' && error.code.trim()
        ? error.code.trim()
        : null
    const rawErrorMessage =
      error && typeof error.message === 'string' && error.message.trim()
        ? error.message.trim()
        : null

    const isPermissionErrorMessage = Boolean(
      rawErrorMessage &&
        /permission denied|row-level security|not allowed|unauthorized|forbidden|jwt/i.test(
          rawErrorMessage,
        ),
    )

    const isBlocked =
      status === 401 ||
      status === 403 ||
      rawErrorCode === '42501' ||
      rawErrorCode === 'PGRST301' ||
      isPermissionErrorMessage

    if (isBlocked) {
      return {
        table: table.name,
        label: table.label,
        count: typeof count === 'number' ? count : null,
        status: typeof status === 'number' ? status : null,
        errorCode: rawErrorCode ?? '미반환 (HEAD 응답)',
        outcome: 'blocked',
        outcomeLabel: '접근 차단',
        detail:
          rawErrorMessage ??
          (statusText
            ? `${statusText} (권한 없음으로 접근 차단)`
            : '권한 없음으로 접근이 차단되었습니다. (HEAD 요청은 응답 본문 미포함)'),
      }
    }

    if (error || hasHttpError) {
      return {
        table: table.name,
        label: table.label,
        count: typeof count === 'number' ? count : null,
        status: typeof status === 'number' ? status : null,
        errorCode: rawErrorCode ?? '미반환',
        outcome: 'error',
        outcomeLabel: '오류 발생',
        detail:
          rawErrorMessage ??
          statusText ??
          'API 조회 요청 처리 중 오류가 발생했습니다.',
      }
    }

    if (typeof count === 'number' && count > 0) {
      return {
        table: table.name,
        label: table.label,
        count,
        status: typeof status === 'number' ? status : 200,
        errorCode: '없음',
        outcome: 'allowed',
        outcomeLabel: '접근 허용 (조회 성공)',
        detail: `실제 API 응답으로 ${count}건이 조회되었습니다.`,
      }
    }

    if (count === 0) {
      return {
        table: table.name,
        label: table.label,
        count: 0,
        status: typeof status === 'number' ? status : 200,
        errorCode: '없음',
        outcome: 'empty',
        outcomeLabel: '0건 조회 (RLS 제한)',
        detail: '요청은 정상 처리되었으나 조회 가능한 데이터가 0건입니다.',
      }
    }

    return {
      table: table.name,
      label: table.label,
      count: null,
      status: typeof status === 'number' ? status : null,
      errorCode: '없음',
      outcome: 'unknown',
      outcomeLabel: '건수 미반환',
      detail: '응답은 수신되었으나 정확한 건수(count)가 반환되지 않았습니다.',
    }
  } catch (err) {
    const message =
      err instanceof Error && err.message
        ? err.message
        : '네트워크 오류로 API 연결 시험을 완료하지 못했습니다.'

    return {
      table: table.name,
      label: table.label,
      count: null,
      status: null,
      errorCode: err instanceof Error && err.name ? err.name : 'NETWORK_ERROR',
      outcome: 'error',
      outcomeLabel: '요청 실패',
      detail: message,
    }
  }
}

/**
 * 정의된 3개 보안 시험 대상 테이블에 대해 실제 Supabase HEAD 건수 조회를 병렬 실행한다.
 * 사전·사후 인증 보호 및 요청 순번 무효화는 호출 계층에서 담당한다.
 *
 * @returns {Promise<Array<object>>} 3개 테이블의 정규화된 HEAD 시험 결과 배열
 */
export function runSecurityHeadTests() {
  return Promise.all(
    TARGET_TABLES.map((table) => fetchTableCountResult(table)),
  )
}

/**
 * 실제 API 응답 결과를 현재 인증 상태의 보안 시험 기준과 비교해 요약 정보를 생성한다.
 *
 * @param {{ authMode: string, results: Array<object> } | null} apiTestRun 실제 시험 실행 결과
 * @returns {{ type: string, badge: string, title: string, message: string } | null}
 */
export function buildResponseSummary(apiTestRun) {
  if (!apiTestRun || !Array.isArray(apiTestRun.results)) {
    return null
  }

  const { authMode, results } = apiTestRun
  const allBlocked = results.every((item) => item.outcome === 'blocked')
  const anyBlocked = results.some((item) => item.outcome === 'blocked')
  const anyError = results.some((item) => item.outcome === 'error')

  if (authMode === 'anonymous' || authMode === 'logged_out') {
    const modeLabel =
      authMode === 'logged_out' ? '로그아웃 이후 상태' : '비로그인 상태'

    if (allBlocked) {
      return {
        type: 'success',
        badge: '합격 기준 일치',
        title: `${modeLabel}에서 3개 테이블 모두 접근 차단됨`,
        message:
          '실제 Supabase API 응답 기준으로 고객, 상품, 주문 테이블 모두 비인증 접근이 차단되었습니다.',
      }
    }

    return {
      type: 'error',
      badge: '기준 불일치',
      title: `${modeLabel} 보안 차단 기준과 다른 응답이 확인되었습니다`,
      message:
        '일부 또는 전체 테이블에서 접근 차단 외의 응답이 반환되었습니다. 아래 테이블별 실제 응답을 확인하세요.',
    }
  }

  const customers = results.find((item) => item.table === 'customers_practice')
  const products = results.find((item) => item.table === 'products_practice')
  const orders = results.find((item) => item.table === 'orders_practice')
  const allSucceeded = results.every(
    (item) => item.outcome === 'allowed' || item.outcome === 'empty',
  )

  if (
    allSucceeded &&
    customers?.count === 4 &&
    products?.count === 5 &&
    orders?.count === 3
  ) {
    return {
      type: 'success',
      badge: '지정 인증 사용자 기준 일치',
      title: '실제 API 응답이 지정 인증 사용자 기준(4 / 5 / 3건)과 일치합니다',
      message:
        '고객 4건, 상품 5건, 주문 3건이 실제 Supabase API를 통해 정상 조회되었습니다.',
    }
  }

  if (allSucceeded && results.every((item) => item.count === 0)) {
    return {
      type: 'info',
      badge: '미허용 인증 사용자 기준 일치',
      title: '실제 API 응답이 미허용 인증 사용자 기준(모두 0건)과 일치합니다',
      message:
        '세 테이블 모두 0건으로 조회되었습니다. 미허용 인증 계정 시험이라면 정상이며, 지정 인증 계정이라면 RLS 정책을 점검하세요.',
    }
  }

  if (anyBlocked || anyError) {
    return {
      type: 'error',
      badge: '오류 또는 차단 발생',
      title: '로그인 상태에서 일부 테이블 조회가 차단되거나 실패했습니다',
      message:
        '세션 상태 또는 테이블 권한(GRANT/RLS)을 확인한 뒤 다시 시험해 주세요.',
    }
  }

  return {
    type: 'warning',
    badge: '예상 기준 외 응답',
    title: '예상 건수 기준과 다른 실제 조회 건수가 반환되었습니다',
    message:
      '아래 테이블별 실제 조회 건수, HTTP 상태 코드 및 오류 코드를 확인하세요.',
  }
}

/**
 * 접근 결과 유형에 따른 배지 스타일 클래스를 반환한다.
 *
 * @param {string} outcome 접근 결과 코드
 * @returns {string} CSS 클래스명
 */
export function getOutcomeBadgeClass(outcome) {
  switch (outcome) {
    case 'allowed':
      return 'status-badge status-badge--success'
    case 'empty':
      return 'status-badge status-badge--info'
    case 'blocked':
      return 'status-badge status-badge--error'
    case 'error':
      return 'status-badge status-badge--warning'
    default:
      return 'status-badge status-badge--neutral'
  }
}

/**
 * 인증 모드 코드를 한국어 라벨로 변환한다.
 *
 * @param {string} authMode 인증 모드
 * @returns {string} 한국어 라벨
 */
export function getAuthModeLabel(authMode) {
  if (authMode === 'authenticated') {
    return '로그인 상태'
  }
  if (authMode === 'logged_out') {
    return '로그아웃 이후 (비로그인)'
  }
  return '비로그인 상태'
}
