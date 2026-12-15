/**
 * V2.0 상세 데이터 조회용 포맷터 및 오류 정규화 유틸리티
 */

const krwNumberFormatter = new Intl.NumberFormat('ko-KR')

const kstDateTimeFormatter = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

/**
 * 입력값을 유한한 숫자로 변환한다.
 * 숫자 또는 공백이 아닌 숫자 문자열만 허용하며, 변환 불가 시 null을 반환한다.
 *
 * @param {unknown} value 변환할 값
 * @returns {number | null} 유한한 숫자 또는 null
 */
export function toFiniteNumber(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) {
      return null
    }
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/**
 * 금액 값을 한국 원화 형식(예: 12,000원)으로 변환한다.
 * 계산하거나 표시할 수 없는 값이면 기본 대체 문자열을 반환한다.
 *
 * @param {unknown} value 금액 값
 * @param {string} [fallback='미확인'] 유효하지 않을 때 표시할 문자열
 * @returns {string} 원화 형식 문자열 또는 대체 문자열
 */
export function formatCurrencyKRW(value, fallback = '미확인') {
  const numericValue = toFiniteNumber(value)
  if (numericValue === null) {
    return fallback
  }
  return `${krwNumberFormatter.format(numericValue)}원`
}

/**
 * 수량 또는 정수 값을 천 단위 쉼표와 단위 문자열로 포맷한다.
 *
 * @param {unknown} value 수량 값
 * @param {string} [unit=''] 단위 문자열 (예: '개', '세')
 * @param {string} [fallback='-'] 유효하지 않을 때 표시할 문자열
 * @returns {string} 포맷된 수량 문자열
 */
export function formatNumberWithUnit(value, unit = '', fallback = '-') {
  const numericValue = toFiniteNumber(value)
  if (numericValue === null) {
    return fallback
  }
  return `${krwNumberFormatter.format(numericValue)}${unit}`
}

/**
 * ISO 일시 문자열을 한국 표준시(Asia/Seoul) 형식으로 변환한다.
 *
 * @param {unknown} value 날짜/시간 값
 * @param {string} [fallback='-'] 유효하지 않을 때 표시할 문자열
 * @returns {string} 한국어 날짜/시간 문자열
 */
export function formatDateTimeKST(value, fallback = '-') {
  if (!value || (typeof value !== 'string' && !(value instanceof Date))) {
    return fallback
  }
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) {
    return fallback
  }
  return kstDateTimeFormatter.format(date)
}

/**
 * 현재 시각을 HH:mm:ss 형식의 한국어 문자열로 반환한다.
 *
 * @returns {string} 현재 시각 문자열
 */
export function formatCurrentTimeKR() {
  return new Date().toLocaleTimeString('ko-KR', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

/**
 * 텍스트 값이 비어 있거나 null/undefined일 때 대체 문자열을 반환한다.
 *
 * @param {unknown} value 표시할 값
 * @param {string} [fallback='-'] 대체 문자열
 * @returns {string} 표시용 문자열
 */
export function formatTextOrFallback(value, fallback = '-') {
  if (value === null || value === undefined) {
    return fallback
  }
  const text = String(value).trim()
  return text ? text : fallback
}

/**
 * Supabase API 조회 오류를 민감 정보 없이 사용자 친화적인 한국어 정보로 정규화한다.
 *
 * @param {unknown} error Supabase 오류 객체 또는 예외 객체
 * @param {number | null} [status=null] HTTP 상태 코드
 * @returns {{ message: string, code: string | null, status: number | null }}
 */
export function normalizeQueryError(error, status = null) {
  const normalizedStatus = typeof status === 'number' ? status : null
  const rawCode =
    error &&
    typeof error === 'object' &&
    typeof error.code === 'string' &&
    error.code.trim()
      ? error.code.trim()
      : null
  const rawMessage =
    error &&
    typeof error === 'object' &&
    typeof error.message === 'string' &&
    error.message.trim()
      ? error.message.trim()
      : ''

  const lowerMessage = rawMessage.toLowerCase()

  if (
    normalizedStatus === 401 ||
    normalizedStatus === 403 ||
    rawCode === '42501' ||
    rawCode === 'PGRST301' ||
    /permission denied|row-level security|not allowed|unauthorized|forbidden/i.test(
      rawMessage,
    )
  ) {
    return {
      message:
        '접근 권한이 없어 데이터를 조회할 수 없습니다. 로그인 세션 및 권한을 확인해 주세요.',
      code: rawCode,
      status: normalizedStatus,
    }
  }

  if (
    lowerMessage.includes('failed to fetch') ||
    lowerMessage.includes('network')
  ) {
    return {
      message: '네트워크 연결 오류로 데이터를 불러오지 못했습니다.',
      code: rawCode ?? 'NETWORK_ERROR',
      status: normalizedStatus,
    }
  }

  if (rawCode === 'PGRST201') {
    return {
      message:
        '연관 테이블 관계 조회 중 외래키 매핑 모호성 오류가 발생했습니다.',
      code: rawCode,
      status: normalizedStatus,
    }
  }

  if (rawMessage) {
    return {
      message: `데이터 조회에 실패했습니다. (${rawMessage})`,
      code: rawCode,
      status: normalizedStatus,
    }
  }

  return {
    message: '데이터 조회 중 알 수 없는 오류가 발생했습니다.',
    code: rawCode,
    status: normalizedStatus,
  }
}
