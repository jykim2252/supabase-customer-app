import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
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

const MOCK_DUMMY_CREDENTIAL = 'mock-dummy-credential-only'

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
 * 공개 useAuth 인터페이스만 사용하여 인증 Context의 동기 Ref 및 React 상태를 관측하는 Probe 컴포넌트.
 * 내부 구현 세부사항(특정 Ref 명칭 등)에 의존하지 않는다.
 *
 * @param {{ onContext: (ctx: object) => void }} props
 */
function ContaminationAuthProbe({ onContext }) {
  const auth = useAuth()

  useEffect(() => {
    onContext(auth)
  }, [auth, onContext])

  return (
    <div data-testid="contamination-auth-probe">
      <span data-testid="probe-authenticated">
        {String(auth.isAuthenticated)}
      </span>
      <span data-testid="probe-email">{auth.currentUserEmail ?? 'none'}</span>
      <span data-testid="probe-loading">{String(auth.isAuthLoading)}</span>
      <span data-testid="probe-submitting">
        {String(auth.isAuthSubmitting)}
      </span>
      <span data-testid="probe-signing-out">{String(auth.isSigningOut)}</span>
      <span data-testid="probe-busy">{String(auth.isAuthBusy)}</span>
      <span data-testid="probe-uncertain">
        {String(auth.isSessionUncertain)}
      </span>
      <span data-testid="probe-reason">
        {auth.sessionUncertaintyReason ?? 'none'}
      </span>
      <span data-testid="probe-version">{String(auth.sessionVersion)}</span>
    </div>
  )
}

/**
 * 비로그인 초기 상태의 AuthProvider + ContaminationAuthProbe를 렌더링한다.
 */
async function renderAnonymousProbe() {
  const controller = getController()
  controller.setGetSessionHandler(async () => ({
    data: { session: null },
    error: null,
  }))

  let latestAuth = null
  const rendered = render(
    <AuthProvider>
      <ContaminationAuthProbe
        onContext={(ctx) => {
          latestAuth = ctx
        }}
      />
    </AuthProvider>,
  )

  await act(async () => {})
  expect(screen.getByTestId('probe-loading').textContent).toBe('false')
  expect(screen.getByTestId('probe-authenticated').textContent).toBe('false')

  return {
    ...rendered,
    controller,
    getAuth: () => latestAuth,
  }
}

/**
 * 비로그인 초기 상태의 App을 렌더링한다.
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
 * 로그인 폼에 가상 이메일과 가상 비밀번호 문자열을 입력하고 form 요소를 반환한다.
 *
 * @param {string} emailInput 가상 이메일
 * @param {string} passwordInput 가상 비밀번호 문자열
 */
function fillLoginForm(emailInput, passwordInput) {
  const emailField = screen.getByLabelText('이메일')
  const passwordField = screen.getByLabelText('비밀번호')
  fireEvent.change(emailField, { target: { value: emailInput } })
  fireEvent.change(passwordField, { target: { value: passwordInput } })
  return emailField.closest('form')
}

/**
 * 상단 공통 내비게이션 메뉴를 통해 지정된 페이지로 이동한다.
 *
 * @param {'홈 (인증)' | '고객 상세 조회' | '상품 상세 조회' | '주문 상세 조회' | '보안 시험 (HEAD)'} linkLabel
 */
function navigateToMenu(linkLabel) {
  const nav = screen.getByRole('navigation', { name: '주요 페이지 메뉴' })
  fireEvent.click(within(nav).getByRole('link', { name: linkLabel }))
}

/**
 * 주문 상세 페이지(/orders)로 이동해 주문 데이터와 집계를 로드해 이전 데이터·집계 미노출 검증 기준을 마련한다.
 * 이후 인증 경합은 /orders 페이지를 유지한 채 발생시켜 라우트 언마운트가 아닌 인증 무효화를 검증한다.
 *
 * @param {ReturnType<typeof createMockSupabaseController>} controller
 */
async function loadPreviousOrdersOnApp(controller) {
  navigateToMenu('주문 상세 조회')

  const beforeCount = controller.getPendingSelectRequests('orders_practice').length
  fireEvent.click(screen.getByRole('button', { name: '데이터 조회' }))
  const pendingOrders = controller.getPendingSelectRequests('orders_practice')
  expect(pendingOrders).toHaveLength(beforeCount + 1)

  await act(async () => {
    pendingOrders[pendingOrders.length - 1].deferred.resolve({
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
 * 보안 시험 페이지(/security)에서 HEAD 버튼 보호 상태와 클릭 시 신규 HEAD 요청 증가량을 측정한다.
 *
 * @param {ReturnType<typeof createMockSupabaseController>} controller
 */
function probeHeadAttempt(controller) {
  navigateToMenu('보안 시험 (HEAD)')
  const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
  const headConnected = headBtn.isConnected
  const headDisabled = headBtn.disabled
  const beforeCount = controller.getPendingHeadRequests().length
  fireEvent.click(headBtn)
  const headDelta = controller.getPendingHeadRequests().length - beforeCount
  return { headConnected, headDisabled, headDelta }
}

/**
 * 보호된 고객·상품·주문 상세 페이지(/orders, /customers, /products)에서
 * 상세 조회 버튼 부재 여부 및 클릭 시 SELECT 증가량을 측정한다.
 *
 * @param {ReturnType<typeof createMockSupabaseController>} controller
 */
function probeDetailSelectAttempts(controller) {
  const customerBefore =
    controller.getPendingSelectRequests('customers_practice').length
  const productBefore =
    controller.getPendingSelectRequests('products_practice').length
  const orderBefore =
    controller.getPendingSelectRequests('orders_practice').length

  let anyDetailButtonPresent = false
  for (const label of ['주문 상세 조회', '고객 상세 조회', '상품 상세 조회']) {
    navigateToMenu(label)
    const btn = screen.queryByRole('button', { name: '데이터 조회' })
    if (btn) {
      anyDetailButtonPresent = true
      fireEvent.click(btn)
    }
  }

  return {
    detailTabsAbsent: !anyDetailButtonPresent,
    customerSelectDelta:
      controller.getPendingSelectRequests('customers_practice').length -
      customerBefore,
    productSelectDelta:
      controller.getPendingSelectRequests('products_practice').length -
      productBefore,
    orderSelectDelta:
      controller.getPendingSelectRequests('orders_practice').length -
      orderBefore,
  }
}

/**
 * 이전 주문 데이터 및 주문 집계가 현재 화면에 재노출되지 않았는지 확인한다.
 */
function assertNoPreviousOrderExposure() {
  expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
  expect(screen.queryByText('320,000원')).toBeNull()
  expect(screen.queryByText('전체 주문 건수')).toBeNull()
}

/**
 * BF-15B 선행 경로를 통해 Probe에서 STALE_LOGIN_DURING_LOGOUT 상태를 구성한다.
 * (Context = 사용자 B, SDK = 사용자 A)
 *
 * @param {object} sessionA
 * @param {object} sessionB
 */
async function setupStaleLoginDuringLogoutOnProbe(sessionA, sessionB) {
  const probe = await renderAnonymousProbe()
  const controller = probe.controller

  const loginDeferredA = createDeferred()
  controller.setSignInHandler(() => loginDeferredA.promise)

  let loginPromiseA = null
  await act(async () => {
    loginPromiseA = probe
      .getAuth()
      .login(MOCK_USERS.authorized.email, MOCK_DUMMY_CREDENTIAL)
  })
  await act(async () => {
    controller.emitAuthEvent('SIGNED_IN', sessionB)
  })

  const signOutDeferred = createDeferred()
  controller.setSignOutHandler(() => signOutDeferred.promise)
  let logoutPromise = null
  await act(async () => {
    logoutPromise = probe.getAuth().logout()
  })
  expect(screen.getByTestId('probe-signing-out').textContent).toBe('true')

  // 로그아웃 보류 중 구 로그인 A 성공 → SDK 저장소에 사용자 A 잔류
  controller.setGetSessionHandler(async () => ({
    data: { session: sessionA },
    error: null,
  }))
  await act(async () => {
    loginDeferredA.resolve({
      data: { session: sessionA, user: sessionA.user },
      error: null,
    })
    await loginPromiseA
  })

  // signOut 실패 → getSession()이 A 반환 → STALE_LOGIN_DURING_LOGOUT 진입
  await act(async () => {
    signOutDeferred.resolve({
      error: { message: 'Failed to fetch', code: 'NETWORK' },
    })
    await logoutPromise
  })

  expect(probe.getAuth().isAuthBusyNow()).toBe(false)
  expect(probe.getAuth().isSessionUncertainNow()).toBe(true)
  expect(screen.getByTestId('probe-uncertain').textContent).toBe('true')
  expect(screen.getByTestId('probe-reason').textContent).toBe(
    'STALE_LOGIN_DURING_LOGOUT',
  )
  expect(screen.getByTestId('probe-email').textContent).toBe(
    MOCK_USERS.unauthorized.email,
  )

  return probe
}

/**
 * BF-15B 선행 경로를 통해 App에서 STALE_LOGIN_DURING_LOGOUT 상태를 구성한다.
 * (Context = 사용자 B, SDK = 사용자 A, 이전 주문·집계 제거 확인 포함)
 *
 * @param {object} sessionA
 * @param {object} sessionB
 */
async function setupStaleLoginDuringLogoutOnApp(sessionA, sessionB) {
  const rendered = await renderAnonymousApp()
  const { controller } = rendered

  const loginDeferredA = createDeferred()
  controller.setSignInHandler(() => loginDeferredA.promise)

  const form = fillLoginForm(MOCK_USERS.authorized.email, MOCK_DUMMY_CREDENTIAL)
  await act(async () => {
    fireEvent.submit(form)
  })
  await act(async () => {
    controller.emitAuthEvent('SIGNED_IN', sessionB)
  })

  await loadPreviousOrdersOnApp(controller)

  const signOutDeferred = createDeferred()
  controller.setSignOutHandler(() => signOutDeferred.promise)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
  })
  expect(screen.getByRole('button', { name: '로그아웃 중...' })).toBeTruthy()
  assertNoPreviousOrderExposure()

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

  await act(async () => {
    signOutDeferred.resolve({
      error: { message: 'Failed to fetch', code: 'NETWORK' },
    })
  })

  expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
  assertNoPreviousOrderExposure()
  const initialHead = probeHeadAttempt(controller)
  expect(initialHead).toEqual({
    headConnected: true,
    headDisabled: true,
    headDelta: 0,
  })
  const initialDetail = probeDetailSelectAttempts(controller)
  expect(initialDetail).toEqual({
    detailTabsAbsent: true,
    customerSelectDelta: 0,
    productSelectDelta: 0,
    orderSelectDelta: 0,
  })

  return rendered
}

describe('V3.0 Phase C Step C-0D-A — 세션 오염 위험 이력 보호 시험 (RV-C0B-08 / RV-C0B-09 / RV-C0B-10)', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('BF-16A (RV-C0B-08): STALE_LOGIN_DURING_LOGOUT에서 1차 명시적 재확인 오류 이후 2차 재확인 값이 일치해도 오염 보호가 해제되지 않아야 한다', async () => {
    const sessionA = createMockSession(
      MOCK_USERS.authorized,
      'mock-token-bf16a-a',
    )
    const sessionB = createMockSession(
      MOCK_USERS.unauthorized,
      'mock-token-bf16a-b',
    )

    // --- 관측 1: 공개 AuthProvider + useAuth Probe 검증 ---
    const probe = await setupStaleLoginDuringLogoutOnProbe(sessionA, sessionB)

    // 4~5. 첫 번째 명시적 재확인에서 getSession 예외 발생
    probe.controller.setGetSessionHandler(async () => {
      throw new Error('Mock transient storage read error')
    })
    await act(async () => {
      await probe.getAuth().reverifySession()
    })
    expect(probe.getAuth().isSessionUncertainNow()).toBe(true)
    expect(screen.getByTestId('probe-uncertain').textContent).toBe('true')

    // 6~7. 두 번째 명시적 재확인에서 SDK와 Context가 사용자 B·동일 토큰으로 일치
    probe.controller.setGetSessionHandler(async () => ({
      data: { session: sessionB },
      error: null,
    }))
    await act(async () => {
      await probe.getAuth().reverifySession()
    })

    const probeSyncBusy = probe.getAuth().isAuthBusyNow()
    const probeSyncUncertain = probe.getAuth().isSessionUncertainNow()
    const probeStateUncertain =
      screen.getByTestId('probe-uncertain').textContent === 'true'
    const probeEmail = screen.getByTestId('probe-email').textContent
    probe.unmount()

    // --- 관측 2: 실제 App 통합 UI · HEAD/SELECT 차단 · 안전 로그아웃 복구 검증 ---
    getController().reset()
    const { controller } = await setupStaleLoginDuringLogoutOnApp(
      sessionA,
      sessionB,
    )

    // 4~5. 첫 번째 명시적 재확인 오류(reject)
    controller.setGetSessionHandler(async () => {
      throw new Error('Mock transient storage read error')
    })
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: '세션 상태 다시 확인' }),
      )
    })
    expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
    expect(probeHeadAttempt(controller)).toEqual({
      headConnected: true,
      headDisabled: true,
      headDelta: 0,
    })

    // 6~7. 두 번째 명시적 재확인 성공(SDK=B 일치) → 오염 위험 이력이 남아 보호 유지 필요
    controller.setGetSessionHandler(async () => ({
      data: { session: sessionB },
      error: null,
    }))
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: '세션 상태 다시 확인' }),
      )
    })

    assertNoPreviousOrderExposure()
    const hasUncertainNotice =
      screen.queryByText('인증 상태 확인 필요') !== null
    const headResult = probeHeadAttempt(controller)
    const detailResult = probeDetailSelectAttempts(controller)

    expect(probeSyncBusy).toBe(false)
    expect(probeEmail).toBe(MOCK_USERS.unauthorized.email)
    expect(headResult.headConnected).toBe(true)

    expect({
      probeSyncUncertain,
      probeStateUncertain,
      hasUncertainNotice,
      headDisabled: headResult.headDisabled,
      headDelta: headResult.headDelta,
      detailTabsAbsent: detailResult.detailTabsAbsent,
      customerSelectDelta: detailResult.customerSelectDelta,
      productSelectDelta: detailResult.productSelectDelta,
      orderSelectDelta: detailResult.orderSelectDelta,
    }).toEqual({
      probeSyncUncertain: true,
      probeStateUncertain: true,
      hasUncertainNotice: true,
      headDisabled: true,
      headDelta: 0,
      detailTabsAbsent: true,
      customerSelectDelta: 0,
      productSelectDelta: 0,
      orderSelectDelta: 0,
    })

    // 정상 복구 assertion: 안전 로그아웃 및 SDK null 확인 후 정상 비인증 HEAD 3건 허용
    controller.setGetSessionHandler(async () => ({
      data: { session: null },
      error: null,
    }))
    controller.setSignOutHandler(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })

    const recoveredHead = probeHeadAttempt(controller)
    expect(recoveredHead).toEqual({
      headConnected: true,
      headDisabled: false,
      headDelta: 3,
    })
  })

  it('BF-16B (RV-C0B-08): STALE_LOGIN_DURING_LOGOUT에서 1차 명시적 재확인 SDK_USER_MISMATCH 이후 2차 재확인 값이 일치해도 오염 보호가 해제되지 않아야 한다', async () => {
    const sessionA = createMockSession(
      MOCK_USERS.authorized,
      'mock-token-bf16b-a',
    )
    const sessionB = createMockSession(
      MOCK_USERS.unauthorized,
      'mock-token-bf16b-b',
    )

    // --- 관측 1: 공개 AuthProvider + useAuth Probe 검증 ---
    const probe = await setupStaleLoginDuringLogoutOnProbe(sessionA, sessionB)

    // 3~4. 첫 번째 명시적 재확인: SDK는 A, Context는 B → SDK_USER_MISMATCH 분기 통과
    probe.controller.setGetSessionHandler(async () => ({
      data: { session: sessionA },
      error: null,
    }))
    await act(async () => {
      await probe.getAuth().reverifySession()
    })
    expect(probe.getAuth().isSessionUncertainNow()).toBe(true)
    expect(screen.getByTestId('probe-uncertain').textContent).toBe('true')

    // 5~7. 두 번째 명시적 재확인(방어적 Mock): SDK가 B를 반환해 값 일치
    probe.controller.setGetSessionHandler(async () => ({
      data: { session: sessionB },
      error: null,
    }))
    await act(async () => {
      await probe.getAuth().reverifySession()
    })

    const probeSyncBusy = probe.getAuth().isAuthBusyNow()
    const probeSyncUncertain = probe.getAuth().isSessionUncertainNow()
    const probeStateUncertain =
      screen.getByTestId('probe-uncertain').textContent === 'true'
    const probeEmail = screen.getByTestId('probe-email').textContent
    probe.unmount()

    // --- 관측 2: 실제 App 통합 UI · HEAD/SELECT 차단 · 안전 로그아웃 복구 검증 ---
    getController().reset()
    const { controller } = await setupStaleLoginDuringLogoutOnApp(
      sessionA,
      sessionB,
    )

    // 3~4. 첫 번째 명시적 재확인: SDK=A (SDK_USER_MISMATCH)
    controller.setGetSessionHandler(async () => ({
      data: { session: sessionA },
      error: null,
    }))
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: '세션 상태 다시 확인' }),
      )
    })
    expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
    expect(probeHeadAttempt(controller)).toEqual({
      headConnected: true,
      headDisabled: true,
      headDelta: 0,
    })

    // 5~7. 두 번째 명시적 재확인: SDK=B 일치 → 안전 로그아웃 전 오염 보호 유지 필요
    controller.setGetSessionHandler(async () => ({
      data: { session: sessionB },
      error: null,
    }))
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: '세션 상태 다시 확인' }),
      )
    })

    assertNoPreviousOrderExposure()
    const hasUncertainNotice =
      screen.queryByText('인증 상태 확인 필요') !== null
    const headResult = probeHeadAttempt(controller)
    const detailResult = probeDetailSelectAttempts(controller)

    expect(probeSyncBusy).toBe(false)
    expect(probeEmail).toBe(MOCK_USERS.unauthorized.email)
    expect(headResult.headConnected).toBe(true)

    expect({
      probeSyncUncertain,
      probeStateUncertain,
      hasUncertainNotice,
      headDisabled: headResult.headDisabled,
      headDelta: headResult.headDelta,
      detailTabsAbsent: detailResult.detailTabsAbsent,
      customerSelectDelta: detailResult.customerSelectDelta,
      productSelectDelta: detailResult.productSelectDelta,
      orderSelectDelta: detailResult.orderSelectDelta,
    }).toEqual({
      probeSyncUncertain: true,
      probeStateUncertain: true,
      hasUncertainNotice: true,
      headDisabled: true,
      headDelta: 0,
      detailTabsAbsent: true,
      customerSelectDelta: 0,
      productSelectDelta: 0,
      orderSelectDelta: 0,
    })

    // 정상 복구 assertion: 안전 로그아웃 및 SDK null 확인 후 정상 비인증 HEAD 3건 허용
    controller.setGetSessionHandler(async () => ({
      data: { session: null },
      error: null,
    }))
    controller.setSignOutHandler(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })

    const recoveredHead = probeHeadAttempt(controller)
    expect(recoveredHead).toEqual({
      headConnected: true,
      headDisabled: false,
      headDelta: 3,
    })
  })

  it('BF-17 (RV-C0B-09): 로그아웃 중 이전 로그인 A 성공 후 1차 로그아웃·재확인 실패와 2차 로그아웃 실패가 이어져도 이전 사용자 A를 정상 인증으로 오채택하지 않아야 한다', async () => {
    const sessionA = createMockSession(
      MOCK_USERS.authorized,
      'mock-token-bf17-a',
    )
    const sessionB = createMockSession(
      MOCK_USERS.unauthorized,
      'mock-token-bf17-b',
    )

    // --- 관측 1: 공개 AuthProvider + useAuth Probe 검증 (실제 SDK 이벤트 순서 반영) ---
    const probe = await renderAnonymousProbe()
    const obsController = probe.controller
    const obsLoginDeferredA = createDeferred()
    obsController.setSignInHandler(() => obsLoginDeferredA.promise)

    // 1~2. 이전 로그인 A 보류 → 외부 SIGNED_IN(B) 확정
    let obsLoginPromiseA = null
    await act(async () => {
      obsLoginPromiseA = probe
        .getAuth()
        .login(MOCK_USERS.authorized.email, MOCK_DUMMY_CREDENTIAL)
    })
    await act(async () => {
      obsController.emitAuthEvent('SIGNED_IN', sessionB)
    })

    // 3. 1차 로그아웃 요청 보류
    const obsSignOutDeferred1 = createDeferred()
    obsController.setSignOutHandler(() => obsSignOutDeferred1.promise)
    let obsLogoutPromise1 = null
    await act(async () => {
      obsLogoutPromise1 = probe.getAuth().logout()
    })
    expect(screen.getByTestId('probe-signing-out').textContent).toBe('true')

    // 4. 실제 SDK 순서: 저장 세션 A 변경 → SIGNED_IN(A) 선행 발행 → 로그인 A Promise 반환
    obsController.setGetSessionHandler(async () => ({
      data: { session: sessionA },
      error: null,
    }))
    await act(async () => {
      obsController.emitAuthEvent('SIGNED_IN', sessionA)
      obsLoginDeferredA.resolve({
        data: { session: sessionA, user: sessionA.user },
        error: null,
      })
      await obsLoginPromiseA
    })

    // 5~7. 1차 signOut 실패 + 1차 getSession 예외 발생 → 1차 로그아웃 완료 후 불확실 확인
    obsController.setGetSessionHandler(async () => {
      throw new Error('Mock first logout recheck failure')
    })
    await act(async () => {
      obsSignOutDeferred1.resolve({
        error: { message: 'Failed to fetch', code: 'NETWORK' },
      })
      await obsLogoutPromise1
    })
    expect(probe.getAuth().isAuthBusyNow()).toBe(false)
    expect(probe.getAuth().isSessionUncertainNow()).toBe(true)

    // 8~10. 2차 로그아웃 재시도 → 2차 signOut 실패 + 2차 getSession에서 사용자 A 반환
    obsController.setSignOutHandler(async () => ({
      error: { message: 'Failed to fetch', code: 'NETWORK' },
    }))
    obsController.setGetSessionHandler(async () => ({
      data: { session: sessionA },
      error: null,
    }))
    await act(async () => {
      await probe.getAuth().logout()
    })

    const probeSyncBusy = probe.getAuth().isAuthBusyNow()
    const probeSyncUncertain = probe.getAuth().isSessionUncertainNow()
    const probeStateUncertain =
      screen.getByTestId('probe-uncertain').textContent === 'true'
    const probeEmailAfterSecondFail = screen.getByTestId('probe-email').textContent
    const probeAdoptedUserAWithoutProtection =
      probeEmailAfterSecondFail === MOCK_USERS.authorized.email &&
      !probeSyncUncertain
    probe.unmount()

    // --- 관측 2: 실제 App 통합 UI · 반복 로그아웃 실패 · 3차 안전 로그아웃 복구 검증 ---
    getController().reset()
    const { controller } = await renderAnonymousApp()
    const loginDeferredA = createDeferred()
    controller.setSignInHandler(() => loginDeferredA.promise)

    // 1~2. 이전 로그인 A 보류 → 외부 SIGNED_IN(B) 확정 + 이전 주문·집계 로드
    const form = fillLoginForm(
      MOCK_USERS.authorized.email,
      MOCK_DUMMY_CREDENTIAL,
    )
    await act(async () => {
      fireEvent.submit(form)
    })
    await act(async () => {
      controller.emitAuthEvent('SIGNED_IN', sessionB)
    })
    await loadPreviousOrdersOnApp(controller)

    // 3. 1차 로그아웃 보류
    const signOutDeferred1 = createDeferred()
    controller.setSignOutHandler(() => signOutDeferred1.promise)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })
    expect(screen.getByRole('button', { name: '로그아웃 중...' })).toBeTruthy()
    assertNoPreviousOrderExposure()

    // 4. 실제 SDK 순서: 저장 세션 A 반영 → SIGNED_IN(A) 선행 발행 → 로그인 A Promise 완료
    controller.setGetSessionHandler(async () => ({
      data: { session: sessionA },
      error: null,
    }))
    await act(async () => {
      controller.emitAuthEvent('SIGNED_IN', sessionA)
      loginDeferredA.resolve({
        data: { session: sessionA, user: sessionA.user },
        error: null,
      })
    })

    // 5~7. 1차 signOut 실패 + 1차 getSession 예외 → 불확실 상태 확인
    controller.setGetSessionHandler(async () => {
      throw new Error('Mock first logout recheck failure')
    })
    await act(async () => {
      signOutDeferred1.resolve({
        error: { message: 'Failed to fetch', code: 'NETWORK' },
      })
    })
    expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
    expect(probeHeadAttempt(controller)).toEqual({
      headConnected: true,
      headDisabled: true,
      headDelta: 0,
    })

    // 8~10. 2차 로그아웃 재시도 → 2차 signOut 실패 + 2차 getSession에서 사용자 A 반환
    controller.setSignOutHandler(async () => ({
      error: { message: 'Failed to fetch', code: 'NETWORK' },
    }))
    controller.setGetSessionHandler(async () => ({
      data: { session: sessionA },
      error: null,
    }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })

    // 11. 이전 사용자 A 정상 인증 오채택 금지 및 요청 차단 검증
    assertNoPreviousOrderExposure()
    const hasUncertainNotice =
      screen.queryByText('인증 상태 확인 필요') !== null
    const headResult = probeHeadAttempt(controller)
    const detailResult = probeDetailSelectAttempts(controller)

    expect(probeSyncBusy).toBe(false)
    expect(headResult.headConnected).toBe(true)

    expect({
      probeAdoptedUserAWithoutProtection,
      probeSyncUncertain,
      probeStateUncertain,
      hasUncertainNotice,
      headDisabled: headResult.headDisabled,
      headDelta: headResult.headDelta,
      detailTabsAbsent: detailResult.detailTabsAbsent,
      customerSelectDelta: detailResult.customerSelectDelta,
      productSelectDelta: detailResult.productSelectDelta,
      orderSelectDelta: detailResult.orderSelectDelta,
    }).toEqual({
      probeAdoptedUserAWithoutProtection: false,
      probeSyncUncertain: true,
      probeStateUncertain: true,
      hasUncertainNotice: true,
      headDisabled: true,
      headDelta: 0,
      detailTabsAbsent: true,
      customerSelectDelta: 0,
      productSelectDelta: 0,
      orderSelectDelta: 0,
    })

    // 정상 복구 assertion: 3차 안전 로그아웃 성공 및 SDK null 확인 후 정상 비인증 HEAD 3건 허용
    controller.setGetSessionHandler(async () => ({
      data: { session: null },
      error: null,
    }))
    controller.setSignOutHandler(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })

    const recoveredHead = probeHeadAttempt(controller)
    expect(recoveredHead).toEqual({
      headConnected: true,
      headDisabled: false,
      headDelta: 3,
    })
  })

  it('BF-18 (RV-C0B-10): 로그아웃 중 이전 로그인 A 성공 후 실패 재확인 대기 중 TOKEN_REFRESHED로 재확인이 무효화되어도 Busy 해제 후 오염 보호가 유지되어야 한다', async () => {
    const sessionA = createMockSession(
      MOCK_USERS.authorized,
      'mock-token-bf18-a',
    )
    const sessionB1 = createMockSession(
      MOCK_USERS.unauthorized,
      'mock-token-bf18-b1',
    )
    const sessionB2 = createMockSession(
      MOCK_USERS.unauthorized,
      'mock-token-bf18-b2',
    )

    // --- 관측 1: 공개 AuthProvider + useAuth Probe 검증 (방어적 Mock: SIGNED_IN(A) 선행 생략) ---
    const probe = await renderAnonymousProbe()
    const obsController = probe.controller
    const obsLoginDeferredA = createDeferred()
    obsController.setSignInHandler(() => obsLoginDeferredA.promise)

    // 1~2. 이전 로그인 A 보류 → 외부 사용자 B1 확정 (초기 불확실 사유 null)
    let obsLoginPromiseA = null
    await act(async () => {
      obsLoginPromiseA = probe
        .getAuth()
        .login(MOCK_USERS.authorized.email, MOCK_DUMMY_CREDENTIAL)
    })
    await act(async () => {
      obsController.emitAuthEvent('SIGNED_IN', sessionB1)
    })
    expect(probe.getAuth().isSessionUncertainNow()).toBe(false)
    expect(screen.getByTestId('probe-reason').textContent).toBe('none')

    // 3. 사용자 B 로그아웃 시작 및 보류
    const obsSignOutDeferred = createDeferred()
    obsController.setSignOutHandler(() => obsSignOutDeferred.promise)
    let obsLogoutPromise = null
    await act(async () => {
      obsLogoutPromise = probe.getAuth().logout()
    })
    expect(screen.getByTestId('probe-signing-out').textContent).toBe('true')

    // 4. 로그아웃 보류 중 이전 로그인 A 성공 (SIGNED_IN(A) 미발행 방어적 조건)
    const obsRecheckDeferred = createDeferred()
    obsController.setGetSessionHandler(() => obsRecheckDeferred.promise)
    await act(async () => {
      obsLoginDeferredA.resolve({
        data: { session: sessionA, user: sessionA.user },
        error: null,
      })
      await obsLoginPromiseA
    })

    // 5~6. signOut 실패 → reconcileSessionAfterLogoutFailure의 getSession 재확인 보류 진입
    const obsGetSessionBeforeFail =
      obsController.mocks.getSession.mock.calls.length
    await act(async () => {
      obsSignOutDeferred.resolve({
        error: { message: 'Failed to fetch', code: 'NETWORK' },
      })
    })
    expect(obsController.mocks.getSession.mock.calls.length).toBe(
      obsGetSessionBeforeFail + 1,
    )

    // 7~8. getSession 보류 중 TOKEN_REFRESHED(B2) 발행 → Epoch 변경으로 기존 재확인 무효화
    await act(async () => {
      obsController.emitAuthEvent('TOKEN_REFRESHED', sessionB2)
    })

    // 9~10. 이전 getSession 응답(A) 도착 → 조기 폐기 및 logout finally 실행
    await act(async () => {
      obsRecheckDeferred.resolve({
        data: { session: sessionA },
        error: null,
      })
      await obsLogoutPromise
    })

    const probeSyncBusy = probe.getAuth().isAuthBusyNow()
    const probeSyncUncertain = probe.getAuth().isSessionUncertainNow()
    const probeStateUncertain =
      screen.getByTestId('probe-uncertain').textContent === 'true'
    const probeEmail = screen.getByTestId('probe-email').textContent
    probe.unmount()

    // --- 관측 2: 실제 App 통합 UI · Busy 해제 후 요청 차단 · 안전 로그아웃 복구 검증 ---
    getController().reset()
    const { controller } = await renderAnonymousApp()
    const loginDeferredA = createDeferred()
    controller.setSignInHandler(() => loginDeferredA.promise)

    const form = fillLoginForm(
      MOCK_USERS.authorized.email,
      MOCK_DUMMY_CREDENTIAL,
    )
    await act(async () => {
      fireEvent.submit(form)
    })
    await act(async () => {
      controller.emitAuthEvent('SIGNED_IN', sessionB1)
    })
    await loadPreviousOrdersOnApp(controller)

    const signOutDeferred = createDeferred()
    controller.setSignOutHandler(() => signOutDeferred.promise)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })
    expect(screen.getByRole('button', { name: '로그아웃 중...' })).toBeTruthy()
    assertNoPreviousOrderExposure()

    const recheckDeferred = createDeferred()
    controller.setGetSessionHandler(() => recheckDeferred.promise)
    await act(async () => {
      loginDeferredA.resolve({
        data: { session: sessionA, user: sessionA.user },
        error: null,
      })
    })

    const getSessionBeforeFail = controller.mocks.getSession.mock.calls.length
    await act(async () => {
      signOutDeferred.resolve({
        error: { message: 'Failed to fetch', code: 'NETWORK' },
      })
    })
    expect(controller.mocks.getSession.mock.calls.length).toBe(
      getSessionBeforeFail + 1,
    )

    await act(async () => {
      controller.emitAuthEvent('TOKEN_REFRESHED', sessionB2)
    })

    await act(async () => {
      recheckDeferred.resolve({
        data: { session: sessionA },
        error: null,
      })
    })

    // 11. Busy 해제 확인 + 이전 getSession(A)에 의한 세션 변경 금지 + 오염 위험 차단 검증
    assertNoPreviousOrderExposure()
    const logoutBtnAfterFail = screen.getByRole('button', { name: '로그아웃' })
    expect(logoutBtnAfterFail.disabled).toBe(false)
    expect(probeSyncBusy).toBe(false)
    expect(probeEmail).toBe(MOCK_USERS.unauthorized.email)

    const hasUncertainNotice =
      screen.queryByText('인증 상태 확인 필요') !== null
    const headResult = probeHeadAttempt(controller)
    const detailResult = probeDetailSelectAttempts(controller)
    expect(headResult.headConnected).toBe(true)

    expect({
      probeSyncUncertain,
      probeStateUncertain,
      hasUncertainNotice,
      headDisabled: headResult.headDisabled,
      headDelta: headResult.headDelta,
      detailTabsAbsent: detailResult.detailTabsAbsent,
      customerSelectDelta: detailResult.customerSelectDelta,
      productSelectDelta: detailResult.productSelectDelta,
      orderSelectDelta: detailResult.orderSelectDelta,
    }).toEqual({
      probeSyncUncertain: true,
      probeStateUncertain: true,
      hasUncertainNotice: true,
      headDisabled: true,
      headDelta: 0,
      detailTabsAbsent: true,
      customerSelectDelta: 0,
      productSelectDelta: 0,
      orderSelectDelta: 0,
    })

    // 정상 복구 assertion: 안전 로그아웃 및 SDK null 확인 후 정상 비인증 HEAD 3건 허용
    controller.setGetSessionHandler(async () => ({
      data: { session: null },
      error: null,
    }))
    controller.setSignOutHandler(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })

    const recoveredHead = probeHeadAttempt(controller)
    expect(recoveredHead).toEqual({
      headConnected: true,
      headDisabled: false,
      headDelta: 3,
    })
  })
})
