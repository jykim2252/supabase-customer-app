import { useEffect } from 'react'
import { HashRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import {
  MOCK_FIXTURES,
  MOCK_USERS,
  createDeferred,
  createMockSession,
  createMockSupabaseController,
} from './mockSupabase'

const mockController = vi.hoisted(() => ({ current: null }))

vi.mock('../src/lib/supabaseClient', async () => {
  const { createMockSupabaseController: createCtrl } = await import(
    './mockSupabase'
  )
  const controller = createCtrl()
  mockController.current = controller
  return {
    supabase: controller.supabase,
  }
})

import App from '../src/App'
import { AuthProvider } from '../src/context/AuthProvider'
import { useAuth } from '../src/context/useAuth'
import { AppRoutes } from '../src/routes/AppRoutes'

const MOCK_DUMMY_PW = 'mock-fb-dummy-password'
const MOCK_DUMMY_PW_B = 'mock-fb-dummy-password-b'

/**
 * 모의 Supabase 컨트롤러 인스턴스를 반환한다.
 */
function getController() {
  if (!mockController.current) {
    mockController.current = createMockSupabaseController()
  }
  return mockController.current
}

/**
 * 상단 주요 페이지 메뉴의 링크를 클릭해 대상 Hash 라우트로 이동한다.
 *
 * @param {'홈 (인증)' | '고객 상세 조회' | '상품 상세 조회' | '주문 상세 조회' | '보안 시험 (HEAD)'} linkLabel
 */
function navigateToMenu(linkLabel) {
  const nav = screen.getByRole('navigation', { name: '주요 페이지 메뉴' })
  fireEvent.click(within(nav).getByRole('link', { name: linkLabel }))
}

/**
 * 현재 활성화된 상세 페이지의 .detail-panels-wrapper 요소를 반환한다.
 *
 * @param {'customers' | 'products' | 'orders'} pageKey
 */
function getDetailWrapper(pageKey) {
  const titleEl = document.getElementById(`${pageKey}-page-title`)
  const section = titleEl?.closest('section')
  const wrapper = section?.querySelector('.detail-panels-wrapper')
  if (!wrapper) {
    throw new Error(`상세 페이지 래퍼를 찾을 수 없습니다: ${pageKey}`)
  }
  return wrapper
}

/**
 * 현재 화면의 전역 인증 피드백 배너(.feedback-banner) 텍스트를 수집해 반환한다.
 * (AuthPanel의 input#login-email.value 로컬 입력값과 명확히 분리하여 검증한다.)
 *
 * @returns {string}
 */
function getFeedbackBannerText() {
  return Array.from(document.querySelectorAll('.feedback-banner'))
    .map((el) => el.textContent ?? '')
    .join(' ')
}

/**
 * 로그인 폼에 이메일과 비밀번호를 입력하고 form 요소를 반환한다.
 *
 * @param {string} emailInput
 * @param {string} passwordInput
 */
function fillLoginForm(emailInput, passwordInput) {
  const emailField = screen.getByLabelText('이메일')
  const passwordField = screen.getByLabelText('비밀번호')
  fireEvent.change(emailField, { target: { value: emailInput } })
  fireEvent.change(passwordField, { target: { value: passwordInput } })
  return emailField.closest('form')
}

/**
 * 비로그인 초기 상태의 App을 렌더링하고 초기 로딩 해제를 대기한다.
 */
async function renderAnonymousApp() {
  const controller = getController()
  controller.setGetSessionHandler(async () => ({
    data: { session: null },
    error: null,
  }))
  const rendered = render(<App />)
  await screen.findByRole('button', { name: '로그인' })
  return { ...rendered, controller }
}

/**
 * 지정 세션으로 초기화된 App을 렌더링하고 로딩 해제를 대기한다.
 *
 * @param {object} session
 * @param {string} [initialHash='#/']
 */
async function renderAuthenticatedApp(session, initialHash = '#/') {
  const controller = getController()
  controller.setGetSessionHandler(async () => ({
    data: { session },
    error: null,
  }))
  window.history.replaceState(null, '', `/${initialHash}`)
  const rendered = render(<App />)
  await waitFor(() => {
    expect(screen.queryByText('세션 확인 중')).toBeNull()
  })
  return { ...rendered, controller }
}

/**
 * 단일 AuthProvider 인스턴스 내부에서 공개 useAuth 컨텍스트를 직접 관측하기 위한 소비자.
 * (내부 Ref 조작 없이 공개 인터페이스만 읽는다.)
 *
 * @param {{ onContext: (ctx: object) => void }} props
 */
function SharedAuthObserver({ onContext }) {
  const auth = useAuth()

  useEffect(() => {
    onContext(auth)
  }, [auth, onContext])

  return null
}

/**
 * 실제 UI 로그인 폼을 통해 정상 로컬 로그인(SDK SIGNED_IN 선행 + signInWithPassword 성공)을 완료한다.
 *
 * @param {ReturnType<typeof createMockSupabaseController>} controller
 * @param {object} session
 * @param {string} [password]
 */
async function performLocalLogin(controller, session, password = MOCK_DUMMY_PW) {
  controller.setSignInHandler(async () => {
    controller.emitAuthEvent('SIGNED_IN', session)
    return {
      data: { session, user: session.user },
      error: null,
    }
  })

  const form = fillLoginForm(session.user.email, password)
  await act(async () => {
    fireEvent.submit(form)
  })
}

/**
 * /orders 페이지로 이동하여 실제 Mock 주문 및 집계 데이터를 적재한다.
 *
 * @param {ReturnType<typeof createMockSupabaseController>} controller
 */
async function loadMockOrders(controller) {
  if (window.location.hash !== '#/orders') {
    navigateToMenu('주문 상세 조회')
  }
  expect(window.location.hash).toBe('#/orders')

  const beforeCount =
    controller.getPendingSelectRequests('orders_practice').length
  fireEvent.click(
    within(getDetailWrapper('orders')).getByRole('button', {
      name: '데이터 조회',
    }),
  )
  const reqs = controller.getPendingSelectRequests('orders_practice')
  expect(reqs).toHaveLength(beforeCount + 1)

  await act(async () => {
    reqs[reqs.length - 1].deferred.resolve({
      data: MOCK_FIXTURES.orders,
      error: null,
      status: 200,
    })
  })

  expect(screen.getByText('[MOCK] 김시험')).toBeTruthy()
  expect(screen.getByText('320,000원')).toBeTruthy()
  expect(screen.getByText('전체 주문 건수')).toBeTruthy()
}

/**
 * 이전 주문 행과 집계 카드가 화면에 노출되지 않았음을 검증한다.
 */
function assertNoOrderDataExposed() {
  expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
  expect(screen.queryByText('[MOCK] 이검증')).toBeNull()
  expect(screen.queryByText('320,000원')).toBeNull()
  expect(screen.queryByText('전체 주문 건수')).toBeNull()
  expect(screen.queryByText('전체 주문 수량')).toBeNull()
}

describe('V3.0 Phase C Step C-6R-B — 인증 피드백 잔류 결함 재현 시험 및 RED 단계 검증 (FB-01~FB-09)', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('1. 실제 다중 탭 결함 재현 RED 시험 (RV-C6-03A / 03B / 03C — JSDOM Mock 인증 이벤트 모의)', () => {
    it('FB-01 [결함 재현 RED / RV-C6-03A]: 외부 SIGNED_OUT 이후 비로그인 전환 및 주문 제거와 함께 이전 로그인 성공 배너와 A 이메일이 제거되어야 한다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-fb01-a',
      )

      // 1. 사용자 A 정상 로컬 로그인으로 로그인 성공 배너 생성
      await performLocalLogin(controller, sessionA)
      expect(screen.getByText('로그인 성공')).toBeTruthy()
      expect(getFeedbackBannerText()).toContain(MOCK_USERS.authorized.email)

      // 2. /orders 이동 및 주문·집계 적재 확인
      await loadMockOrders(controller)
      expect(screen.getByText('로그인 성공')).toBeTruthy()
      expect(getFeedbackBannerText()).toContain(MOCK_USERS.authorized.email)

      // 3. 외부 탭 로그아웃 모의 (SIGNED_OUT 이벤트 발행)
      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
      })

      // 4. 정상 동작하는 인증 보호 검증 (선행 확인)
      expect(window.location.hash).toBe('#/orders')
      expect(screen.getByText('로그아웃 이후 (비로그인)')).toBeTruthy()
      expect(screen.getByText('로그인된 사용자 없음')).toBeTruthy()
      expect(screen.getByText('비로그인 접근 제한')).toBeTruthy()
      assertNoOrderDataExposed()
      expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()
      expect(
        controller.getPendingSelectRequests('orders_practice'),
      ).toHaveLength(1)

      // 5. [결함 재현 Assertion] 이전 로그인 성공 배너 및 피드백 영역 A 이메일 제거 기대
      expect(screen.queryByText('로그인 성공')).toBeNull()
      expect(getFeedbackBannerText()).not.toContain(MOCK_USERS.authorized.email)
    })

    it('FB-02 [결함 재현 RED / RV-C6-03B]: 외부 SIGNED_IN 이후 인증 복원 및 HEAD/보호 경로 허용과 함께 이전 로그아웃 완료 배너와 본문이 제거되어야 한다', async () => {
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-fb02-a',
      )
      const { controller } = await renderAuthenticatedApp(sessionA, '#/')

      // 1. 정상 로컬 로그아웃으로 로그아웃 완료 배너 생성
      controller.setSignOutHandler(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        return { error: null }
      })
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })
      expect(screen.getByText('로그아웃 완료')).toBeTruthy()
      expect(getFeedbackBannerText()).toContain('로그아웃이 완료되었습니다')

      // 2. 외부 탭 로그인 모의 (SIGNED_IN 이벤트 발행)
      const reloginSessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-fb02-relogin',
      )
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', reloginSessionA)
      })

      // 3. 정상 동작하는 인증 복원, 보호 경로 접근 및 HEAD 재조회 허용 검증 (선행 확인)
      expect(screen.getByText('로그인됨')).toBeTruthy()
      expect(
        screen.getAllByText(MOCK_USERS.authorized.email).length,
      ).toBeGreaterThanOrEqual(1)

      navigateToMenu('주문 상세 조회')
      expect(
        within(getDetailWrapper('orders')).getByRole('button', {
          name: '데이터 조회',
        }).disabled,
      ).toBe(false)

      navigateToMenu('보안 시험 (HEAD)')
      const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
      expect(headBtn.disabled).toBe(false)
      fireEvent.click(headBtn)
      const headReqs = controller.getPendingHeadRequests()
      expect(headReqs).toHaveLength(3)
      await act(async () => {
        headReqs[0].deferred.resolve({ count: 4, error: null, status: 200 })
        headReqs[1].deferred.resolve({ count: 5, error: null, status: 200 })
        headReqs[2].deferred.resolve({ count: 3, error: null, status: 200 })
      })
      expect(
        screen.getByText(
          '실제 API 응답이 지정 인증 사용자 기준(4 / 5 / 3건)과 일치합니다',
        ),
      ).toBeTruthy()

      // 4. [결함 재현 Assertion] 이전 로그아웃 완료 배너 및 본문 제거 기대
      expect(screen.queryByText('로그아웃 완료')).toBeNull()
      expect(getFeedbackBannerText()).not.toContain('로그아웃이 완료되었습니다')
    })

    it('FB-03A [결함 재현 RED / RV-C6-03C]: SIGNED_OUT 없이 외부 SIGNED_IN(B) 직접 전환 시 이전 A 로그인 피드백·이메일이 제거되고 B 0건 조회 및 경로 이동 후에도 부활하지 않아야 한다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-fb03a-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-fb03a-b',
      )

      // 1. 사용자 A 로컬 로그인 성공 및 /orders 주문·집계 적재
      await performLocalLogin(controller, sessionA)
      expect(screen.getByText('로그인 성공')).toBeTruthy()
      expect(getFeedbackBannerText()).toContain(MOCK_USERS.authorized.email)
      await loadMockOrders(controller)

      // 2. SIGNED_OUT 없이 외부 SIGNED_IN(B) 직접 전환 발행
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })

      // 3. 정상 동작하는 B 인증 전환, 이전 주문·집계 제거, B 명시 조회 0건 확인 (선행 확인)
      expect(screen.getByText('로그인됨')).toBeTruthy()
      expect(
        screen.getAllByText(MOCK_USERS.unauthorized.email).length,
      ).toBeGreaterThanOrEqual(1)
      assertNoOrderDataExposed()

      fireEvent.click(
        within(getDetailWrapper('orders')).getByRole('button', {
          name: '데이터 조회',
        }),
      )
      const orderReqs = controller.getPendingSelectRequests('orders_practice')
      expect(orderReqs).toHaveLength(2)
      await act(async () => {
        orderReqs[1].deferred.resolve({ data: [], error: null, status: 200 })
      })
      expect(
        within(getDetailWrapper('orders')).getByText('조회 결과 없음'),
      ).toBeTruthy()

      // 4. [결함 재현 Assertion] 이전 A의 로그인 성공 피드백 및 A 이메일 제거 기대
      expect(screen.queryByText('로그인 성공')).toBeNull()
      expect(getFeedbackBannerText()).not.toContain(MOCK_USERS.authorized.email)

      // 5. Home 및 Security 경로 이동 후에도 이전 피드백 부활 없음
      navigateToMenu('홈 (인증)')
      expect(screen.queryByText('로그인 성공')).toBeNull()
      expect(getFeedbackBannerText()).not.toContain(MOCK_USERS.authorized.email)

      navigateToMenu('보안 시험 (HEAD)')
      expect(screen.queryByText('로그인 성공')).toBeNull()
      expect(getFeedbackBannerText()).not.toContain(MOCK_USERS.authorized.email)
    })

    it('FB-03B [결함 재현 RED / RV-C6-03C]: 외부 SIGNED_OUT 경유 후 외부 SIGNED_IN(B) 전환 시 각 단계에서 이전 A 피드백·이메일이 제거되고 부활하지 않아야 한다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-fb03b-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-fb03b-b',
      )

      // 1. 사용자 A 로컬 로그인 성공
      await performLocalLogin(controller, sessionA)
      expect(screen.getByText('로그인 성공')).toBeTruthy()
      expect(getFeedbackBannerText()).toContain(MOCK_USERS.authorized.email)

      // 2. 1단계: 외부 SIGNED_OUT 발행
      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
      })
      expect(screen.getByText('로그인된 사용자 없음')).toBeTruthy()
      // (참고: AuthPanel의 input#login-email.value 로컬 입력 보존 정책은 피드백 배너 결함과 구분한다)
      expect(screen.getByLabelText('이메일').value).toBe(
        MOCK_USERS.authorized.email,
      )

      // 1단계 직후 피드백 영역 검증 [결함 재현 지점]
      expect(screen.queryByText('로그인 성공')).toBeNull()
      expect(getFeedbackBannerText()).not.toContain(MOCK_USERS.authorized.email)

      // 3. 2단계: 외부 SIGNED_IN(B) 발행 후 A 피드백·이메일 부활 없음 검증
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })
      expect(screen.getByText('로그인됨')).toBeTruthy()
      expect(
        screen.getAllByText(MOCK_USERS.unauthorized.email).length,
      ).toBeGreaterThanOrEqual(1)
      expect(screen.queryByText('로그인 성공')).toBeNull()
      expect(getFeedbackBannerText()).not.toContain(MOCK_USERS.authorized.email)
    })
  })

  describe('2. 정상 로컬 인증 및 TOKEN_REFRESHED 회귀 대조군 (FB-04A/B, FB-05A/B, FB-06)', () => {
    it('FB-04A [회귀 대조군]: 정상 로컬 로그인 중 SDK SIGNED_IN 선행 후 로그인 Promise 성공 시 로그인 성공 배너가 정상 생성되고 이동 후 1개만 유지된다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-fb04a-a',
      )
      const loginDeferred = createDeferred()
      controller.setSignInHandler(() => loginDeferred.promise)

      const form = fillLoginForm(MOCK_USERS.authorized.email, MOCK_DUMMY_PW)
      await act(async () => {
        fireEvent.submit(form)
      })

      // 1. SDK SIGNED_IN 선행 도착
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionA)
      })

      // 2. 로그인 Promise 성공 완료
      await act(async () => {
        loginDeferred.resolve({
          data: { session: sessionA, user: sessionA.user },
          error: null,
        })
      })

      expect(screen.getAllByText('로그인 성공')).toHaveLength(1)
      expect(getFeedbackBannerText()).toContain(MOCK_USERS.authorized.email)

      // 3. 페이지 이동 후에도 단일 피드백 유지
      navigateToMenu('고객 상세 조회')
      expect(screen.getAllByText('로그인 성공')).toHaveLength(1)
      navigateToMenu('보안 시험 (HEAD)')
      expect(screen.getAllByText('로그인 성공')).toHaveLength(1)
    })

    it('FB-04B [회귀 대조군]: 정상 로컬 로그인 완료 이후 동일 사용자·동일 토큰 SIGNED_IN이 후행 도착해도 로그인 성공 피드백이 제거되지 않는다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-fb04b-same',
      )

      // signInWithPassword 먼저 완료 (SIGNED_IN 미선행)
      controller.setSignInHandler(async () => ({
        data: { session: sessionA, user: sessionA.user },
        error: null,
      }))
      const form = fillLoginForm(MOCK_USERS.authorized.email, MOCK_DUMMY_PW)
      await act(async () => {
        fireEvent.submit(form)
      })
      expect(screen.getAllByText('로그인 성공')).toHaveLength(1)

      // 동일 사용자·동일 토큰 SIGNED_IN 후행 발행
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionA)
      })
      expect(screen.getAllByText('로그인 성공')).toHaveLength(1)
      expect(getFeedbackBannerText()).toContain(MOCK_USERS.authorized.email)
    })

    it('FB-05A [회귀 대조군]: 정상 로컬 로그아웃 완료 후 동일 SIGNED_OUT 이벤트가 2회 추가 도착해도 로그아웃 완료 피드백이 단일 유지된다', async () => {
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-fb05a-a',
      )
      const { controller } = await renderAuthenticatedApp(sessionA, '#/')

      controller.setSignOutHandler(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        return { error: null }
      })
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })
      expect(screen.getAllByText('로그아웃 완료')).toHaveLength(1)

      // 추가 중복 SIGNED_OUT 2회 발행
      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        controller.emitAuthEvent('SIGNED_OUT', null)
      })
      expect(screen.getAllByText('로그아웃 완료')).toHaveLength(1)
      expect(getFeedbackBannerText()).toContain('로그아웃이 완료되었습니다')
    })

    it('FB-05B [경계 관측·보존 대조군 / RV-C6RA-01]: 불확실 상태의 기존 BF-05C 로그아웃 완료 및 BF-14 경합 error 피드백이 지연 SIGNED_OUT 이후에도 유지되고 HEAD/SELECT가 차단된다', async () => {
      // --- 관측 1: BF-05C 경로(미정산 로그인 A 잔존 중 B 로그아웃 완료) + 추가 지연 SIGNED_OUT ---
      const { controller, unmount } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-fb05b-1-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-fb05b-1-b',
      )
      const loginDeferredA1 = createDeferred()
      controller.setSignInHandler(() => loginDeferredA1.promise)

      const form1 = fillLoginForm(MOCK_USERS.authorized.email, MOCK_DUMMY_PW)
      await act(async () => {
        fireEvent.submit(form1)
      })
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })

      controller.setSignOutHandler(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        return { error: null }
      })
      controller.setGetSessionHandler(async () => ({
        data: { session: null },
        error: null,
      }))
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })

      // BF-05C 명세: 활성 로그아웃 완료 후 미정산 로그인 A로 인해 불확실 유지 + 로그아웃 완료 유지
      expect(screen.getByText('로그아웃 완료')).toBeTruthy()
      expect(
        screen.getByRole('button', { name: '세션 초기화 (로그아웃 재시도)' }),
      ).toBeTruthy()

      // 이미 정리된 로그아웃 작업 이후 추가 지연 SIGNED_OUT 도착
      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
      })
      expect(screen.getByText('로그아웃 완료')).toBeTruthy()
      expect(
        screen.getByRole('button', { name: '세션 초기화 (로그아웃 재시도)' }),
      ).toBeTruthy()
      expect(
        screen.getByRole('button', { name: '세션 상태 다시 확인' }),
      ).toBeTruthy()

      navigateToMenu('보안 시험 (HEAD)')
      const headBtn1 = screen.getByRole('button', {
        name: 'API 연결 시험 실행',
      })
      expect(headBtn1.disabled).toBe(true)
      fireEvent.click(headBtn1)
      expect(controller.getPendingHeadRequests()).toHaveLength(0)

      navigateToMenu('고객 상세 조회')
      expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()
      expect(controller.getPendingSelectRequests()).toHaveLength(0)

      unmount()
      controller.reset()
      window.history.replaceState(null, '', '/')

      // --- 관측 2: BF-14 경로(인증 이벤트 경합 감지 error 피드백) + 외부 SIGNED_OUT ---
      const { controller: ctrl2 } = await renderAnonymousApp()
      const loginDeferredA2 = createDeferred()
      ctrl2.setSignInHandler(() => loginDeferredA2.promise)

      const form2 = fillLoginForm(MOCK_USERS.authorized.email, MOCK_DUMMY_PW)
      await act(async () => {
        fireEvent.submit(form2)
      })
      await act(async () => {
        ctrl2.emitAuthEvent('SIGNED_IN', sessionB)
      })
      await act(async () => {
        ctrl2.emitAuthEvent('SIGNED_IN', sessionA)
      })
      expect(screen.getByText('인증 이벤트 경합 감지')).toBeTruthy()

      // 미정산 로그인 A 잔존 중 외부 SIGNED_OUT 도착 → 경합 error 피드백 및 복구 안내·차단 유지
      await act(async () => {
        ctrl2.emitAuthEvent('SIGNED_OUT', null)
      })
      expect(screen.getByText('인증 이벤트 경합 감지')).toBeTruthy()
      expect(
        screen.getByRole('button', { name: '세션 초기화 (로그아웃 재시도)' }),
      ).toBeTruthy()

      navigateToMenu('보안 시험 (HEAD)')
      expect(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }).disabled,
      ).toBe(true)
      expect(ctrl2.getPendingHeadRequests()).toHaveLength(0)
    })

    it('FB-06 [회귀 대조군]: 동일 사용자 TOKEN_REFRESHED 시 로그인 성공 피드백·이메일·고객 데이터·sessionVersion이 모두 유지되고 추가 SELECT가 0건이다', async () => {
      const controller = getController()
      controller.setGetSessionHandler(async () => ({
        data: { session: null },
        error: null,
      }))

      let sharedAuth = null
      render(
        <AuthProvider>
          <SharedAuthObserver
            onContext={(ctx) => {
              sharedAuth = ctx
            }}
          />
          <HashRouter>
            <AppRoutes />
          </HashRouter>
        </AuthProvider>,
      )
      await screen.findByRole('button', { name: '로그인' })

      const sessionV1 = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-fb06-v1',
      )
      const sessionV2 = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-fb06-v2',
      )

      await performLocalLogin(controller, sessionV1)
      expect(screen.getByText('로그인 성공')).toBeTruthy()
      expect(getFeedbackBannerText()).toContain(MOCK_USERS.authorized.email)

      navigateToMenu('고객 상세 조회')
      fireEvent.click(
        within(getDetailWrapper('customers')).getByRole('button', {
          name: '데이터 조회',
        }),
      )
      const custReq = controller.getPendingSelectRequests('customers_practice')[0]
      await act(async () => {
        custReq.deferred.resolve({
          data: MOCK_FIXTURES.customers,
          error: null,
          status: 200,
        })
      })
      expect(screen.getByText('[MOCK] 김시험')).toBeTruthy()

      const versionBeforeRefresh = sharedAuth.getCurrentSessionVersion()
      await act(async () => {
        controller.emitAuthEvent('TOKEN_REFRESHED', sessionV2)
      })

      expect(screen.getByText('로그인 성공')).toBeTruthy()
      expect(getFeedbackBannerText()).toContain(MOCK_USERS.authorized.email)
      expect(screen.getByText('[MOCK] 김시험')).toBeTruthy()
      expect(
        controller.getPendingSelectRequests('customers_practice'),
      ).toHaveLength(1)
      expect(sharedAuth.getCurrentSessionVersion()).toBe(versionBeforeRefresh)
    })
  })

  describe('3. 인증 불확실 상태 모순 성공 피드백 차단 RED 시험 (FB-07A / FB-07B / RV-C6RA-02)', () => {
    it('FB-07A [결함 재현 RED / RV-C6RA-02]: 정상 로그인 성공 피드백이 이미 존재하는 상태에서 공개 reverifySession() 불확실 진입 시 성공 피드백이 제거되고 복구 안내와 요청 차단이 유지되어야 한다', async () => {
      const controller = getController()
      controller.setGetSessionHandler(async () => ({
        data: { session: null },
        error: null,
      }))

      let sharedAuth = null
      render(
        <AuthProvider>
          <SharedAuthObserver
            onContext={(ctx) => {
              sharedAuth = ctx
            }}
          />
          <HashRouter>
            <AppRoutes />
          </HashRouter>
        </AuthProvider>,
      )
      await screen.findByRole('button', { name: '로그인' })

      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-fb07a-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-fb07a-b',
      )

      // 1. 사전 조건: 정상 로컬 로그인으로 isSessionUncertain=false 상태에서 로그인 성공 피드백 실재 확인
      await performLocalLogin(controller, sessionA)
      expect(sharedAuth.isSessionUncertain).toBe(false)
      expect(screen.getByText('로그인 성공')).toBeTruthy()
      expect(getFeedbackBannerText()).toContain(MOCK_USERS.authorized.email)

      // 2. 공개 API reverifySession() 실행 시 SDK가 불일치 세션(B)을 반환 → 인증 불확실 진입
      controller.setGetSessionHandler(async () => ({
        data: { session: sessionB },
        error: null,
      }))
      await act(async () => {
        await sharedAuth.reverifySession()
      })

      // 3. 정상 동작하는 불확실 복구 안내 및 HEAD/SELECT 차단 선행 확인
      expect(sharedAuth.isSessionUncertain).toBe(true)
      expect(sharedAuth.isSessionUncertainNow()).toBe(true)
      expect(
        screen.getByRole('button', { name: '세션 상태 다시 확인' }),
      ).toBeTruthy()

      navigateToMenu('보안 시험 (HEAD)')
      const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
      expect(headBtn.disabled).toBe(true)
      fireEvent.click(headBtn)
      expect(controller.getPendingHeadRequests()).toHaveLength(0)

      navigateToMenu('고객 상세 조회')
      expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()
      expect(controller.getPendingSelectRequests()).toHaveLength(0)

      // 4. [결함 재현 Assertion] 불확실 진입 후 모순되는 기존 로그인 성공 피드백 제거 기대
      expect(screen.queryByText('로그인 성공')).toBeNull()

      // 5. 복구 대조군: SDK 일치(sessionA) 재확인 후 정상 복구
      controller.setGetSessionHandler(async () => ({
        data: { session: sessionA },
        error: null,
      }))
      await act(async () => {
        fireEvent.click(
          screen.getByRole('button', { name: '세션 상태 다시 확인' }),
        )
      })
      expect(sharedAuth.isSessionUncertain).toBe(false)
      expect(
        within(getDetailWrapper('customers')).getByRole('button', {
          name: '데이터 조회',
        }).disabled,
      ).toBe(false)
    })

    it('FB-07B [결함 재현 RED / RV-C6RA-02]: UNSETTLED_SUPERSEDED_LOGIN 불확실 상태가 활성화된 채 공개 login()이 완료되어 불확실이 유지될 때 로그인 성공 피드백이 새로 생성되지 않아야 한다', async () => {
      const controller = getController()
      controller.setGetSessionHandler(async () => ({
        data: { session: null },
        error: null,
      }))

      let sharedAuth = null
      render(
        <AuthProvider>
          <SharedAuthObserver
            onContext={(ctx) => {
              sharedAuth = ctx
            }}
          />
          <HashRouter>
            <AppRoutes />
          </HashRouter>
        </AuthProvider>,
      )
      await screen.findByRole('button', { name: '로그인' })

      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-fb07b-b',
      )

      // 1. 로그인 A 보류 중 외부 SIGNED_OUT 발행 → UNSETTLED_SUPERSEDED_LOGIN 불확실 상태 진입 (로그인 성공 미존재)
      const loginDeferredA = createDeferred()
      controller.setSignInHandler(() => loginDeferredA.promise)
      const formA = fillLoginForm(MOCK_USERS.authorized.email, MOCK_DUMMY_PW)
      await act(async () => {
        fireEvent.submit(formA)
      })
      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
      })

      expect(sharedAuth.isSessionUncertain).toBe(true)
      expect(sharedAuth.sessionUncertaintyReason).toBe(
        'UNSETTLED_SUPERSEDED_LOGIN',
      )
      expect(screen.queryByText('로그인 성공')).toBeNull()

      // 2. 불확실 상태에서 공개 login 폼으로 사용자 B 로그인 완료 (SIGNED_IN 미발행, A는 여전히 미정산)
      controller.setSignInHandler(async () => ({
        data: { session: sessionB, user: sessionB.user },
        error: null,
      }))
      const formB = fillLoginForm(MOCK_USERS.unauthorized.email, MOCK_DUMMY_PW_B)
      await act(async () => {
        fireEvent.submit(formB)
      })

      // 3. A 미정산으로 인해 불확실 보호는 유지되고 복구 배너가 표시됨 (선행 확인)
      expect(sharedAuth.isSessionUncertain).toBe(true)
      expect(sharedAuth.isSessionUncertainNow()).toBe(true)
      expect(
        screen.getByRole('button', { name: '세션 상태 다시 확인' }),
      ).toBeTruthy()

      // 4. [결함 재현 Assertion] 불확실 유지 상태에서는 모순되는 로그인 성공 피드백이 새로 생성되지 않아야 함 (L1212-1221)
      expect(screen.queryByText('로그인 성공')).toBeNull()
    })
  })

  describe('4. 지연된 이전 인증 작업의 모순 피드백 생성 방지 대조군 (FB-08A / FB-08B)', () => {
    it('FB-08A-1 [회귀 대조군]: 보류된 이전 로그인 A가 뒤늦게 성공 완료되어도 로그인 성공 피드백이 생성되지 않고 기존 불확실 보호가 유지된다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-fb08a1-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-fb08a1-b',
      )
      const loginDeferredA = createDeferred()
      controller.setSignInHandler(() => loginDeferredA.promise)

      const form = fillLoginForm(MOCK_USERS.authorized.email, MOCK_DUMMY_PW)
      await act(async () => {
        fireEvent.submit(form)
      })
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })

      controller.setGetSessionHandler(async () => ({
        data: { session: sessionA },
        error: null,
      }))
      await act(async () => {
        loginDeferredA.resolve({
          data: { session: sessionA, user: sessionA.user },
          error: null,
        })
      })

      expect(
        screen.getAllByText(MOCK_USERS.unauthorized.email).length,
      ).toBeGreaterThanOrEqual(1)
      expect(screen.queryByText('로그인 성공')).toBeNull()
      expect(getFeedbackBannerText()).not.toContain(MOCK_USERS.authorized.email)
      // AUTH-CTX-06B 명세: SDK 불일치 감지 시 불확실 보호 활성화는 정상 보안 동작
      expect(
        screen.getByRole('button', { name: '세션 상태 다시 확인' }),
      ).toBeTruthy()
    })

    it('FB-08A-2 [회귀 대조군]: 보류된 이전 로그인 A가 뒤늦게 SDK error로 종료되어도 로그인 실패 피드백이 B 세션을 오염시키지 않는다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-fb08a2-b',
      )
      const loginDeferredA = createDeferred()
      controller.setSignInHandler(() => loginDeferredA.promise)

      const form = fillLoginForm(MOCK_USERS.authorized.email, MOCK_DUMMY_PW)
      await act(async () => {
        fireEvent.submit(form)
      })
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })

      await act(async () => {
        loginDeferredA.resolve({
          data: { session: null, user: null },
          error: { message: 'Invalid login credentials' },
        })
      })

      expect(screen.getByText('인증됨 (로그인 상태)')).toBeTruthy()
      expect(screen.queryByText('로그인 실패')).toBeNull()
      expect(
        screen.queryByText('이메일 또는 비밀번호가 올바르지 않습니다.'),
      ).toBeNull()
    })

    it('FB-08A-3 [회귀 대조군]: 보류된 이전 로그인 A가 뒤늦게 Promise reject되어도 로그인 오류 피드백과 콘솔 오류가 발생하지 않는다', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const { controller } = await renderAnonymousApp()
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-fb08a3-b',
      )
      const loginDeferredA = createDeferred()
      controller.setSignInHandler(() => loginDeferredA.promise)

      const form = fillLoginForm(MOCK_USERS.authorized.email, MOCK_DUMMY_PW)
      await act(async () => {
        fireEvent.submit(form)
      })
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })

      await act(async () => {
        loginDeferredA.reject(new TypeError('Failed to fetch'))
      })

      expect(screen.getByText('인증됨 (로그인 상태)')).toBeTruthy()
      expect(screen.queryByText('로그인 오류')).toBeNull()
      expect(errorSpy).not.toHaveBeenCalled()
    })

    it('FB-08B-1 [회귀 대조군]: 보류된 이전 로그아웃이 사용자 B 전환 후 성공 완료되어도 로그아웃 완료 피드백이 B 세션을 오염시키지 않는다', async () => {
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-fb08b1-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-fb08b1-b',
      )
      const { controller } = await renderAuthenticatedApp(sessionA, '#/')

      const signOutDeferred = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred.promise)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })

      await act(async () => {
        signOutDeferred.resolve({ error: null })
      })

      expect(screen.getByText('인증됨 (로그인 상태)')).toBeTruthy()
      expect(
        screen.getAllByText(MOCK_USERS.unauthorized.email).length,
      ).toBeGreaterThanOrEqual(1)
      expect(screen.queryByText('로그아웃 완료')).toBeNull()
    })

    it('FB-08B-2 [회귀 대조군]: 보류된 이전 로그아웃이 사용자 B 전환 후 SDK error로 종료되어도 로그아웃 실패 피드백이 생성되지 않는다', async () => {
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-fb08b2-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-fb08b2-b',
      )
      const { controller } = await renderAuthenticatedApp(sessionA, '#/')

      const signOutDeferred = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred.promise)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })

      await act(async () => {
        signOutDeferred.resolve({
          error: { message: 'Failed to fetch', code: 'NETWORK' },
        })
      })

      expect(screen.getByText('인증됨 (로그인 상태)')).toBeTruthy()
      expect(screen.queryByText('로그아웃 실패')).toBeNull()
    })

    it('FB-08B-3 [회귀 대조군]: 보류된 이전 로그아웃이 사용자 B 전환 후 Promise reject되어도 로그아웃 오류 피드백이 생성되지 않는다', async () => {
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-fb08b3-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-fb08b3-b',
      )
      const { controller } = await renderAuthenticatedApp(sessionA, '#/')

      const signOutDeferred = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred.promise)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })

      await act(async () => {
        signOutDeferred.reject(new Error('Mock signOut network drop'))
      })

      expect(screen.getByText('인증됨 (로그인 상태)')).toBeTruthy()
      expect(screen.queryByText('로그아웃 오류')).toBeNull()
    })
  })

  describe('5. 동일 사용자 신규 토큰 SIGNED_IN 경계 관측 (FB-09 / RV-C6RA-03)', () => {
    it('FB-09 [관측 시험 / RV-C6RA-03]: 정상 로컬 로그인 성공 후 동일 사용자·다른 토큰 SIGNED_IN 발행 시 isNewSessionForSameUser에 의한 sessionVersion 증가 및 현재 피드백 상태를 관측한다', async () => {
      const controller = getController()
      controller.setGetSessionHandler(async () => ({
        data: { session: null },
        error: null,
      }))

      let sharedAuth = null
      render(
        <AuthProvider>
          <SharedAuthObserver
            onContext={(ctx) => {
              sharedAuth = ctx
            }}
          />
          <HashRouter>
            <AppRoutes />
          </HashRouter>
        </AuthProvider>,
      )
      await screen.findByRole('button', { name: '로그인' })

      const sessionV1 = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-fb09-v1',
      )
      const sessionV2 = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-fb09-v2',
      )

      // 1. 정상 로컬 로그인(v1) 및 /customers 조회 완료
      await performLocalLogin(controller, sessionV1)
      expect(screen.getByText('로그인 성공')).toBeTruthy()

      navigateToMenu('고객 상세 조회')
      fireEvent.click(
        within(getDetailWrapper('customers')).getByRole('button', {
          name: '데이터 조회',
        }),
      )
      const req = controller.getPendingSelectRequests('customers_practice')[0]
      await act(async () => {
        req.deferred.resolve({
          data: MOCK_FIXTURES.customers,
          error: null,
          status: 200,
        })
      })
      expect(screen.getByText('[MOCK] 김시험')).toBeTruthy()

      const versionBeforeNewToken = sharedAuth.getCurrentSessionVersion()

      // 2. 동일 사용자·다른 토큰 SIGNED_IN 발행 (TOKEN_REFRESHED 및 동일 토큰 SIGNED_IN과 구분)
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionV2)
      })

      // 관측 결과: isNewSessionForSameUser=true로 sessionVersion이 증가하고 이전 조회 데이터는 초기화됨
      expect(sharedAuth.getCurrentSessionVersion()).toBeGreaterThan(
        versionBeforeNewToken,
      )
      expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
      expect(
        within(getDetailWrapper('customers')).getByText('최초 조회 전'),
      ).toBeTruthy()
      // 현재 구현 관측(명세 미확정): 동일 사용자이므로 이메일 모순은 없으나 이전 로컬 로그인 성공 피드백 객체가 그대로 유지됨
      expect(sharedAuth.authFeedback?.title).toBe('로그인 성공')
    })
  })
})
