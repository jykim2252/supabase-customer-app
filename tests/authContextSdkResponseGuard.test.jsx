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
 * 공개 useAuth 인터페이스만 사용해 인증 Context의 동기 Ref와 React 상태를 관측하는 시험용 Probe.
 *
 * @param {{ onContext: (ctx: object) => void }} props
 */
function SdkResponseAuthProbe({ onContext }) {
  const auth = useAuth()

  useEffect(() => {
    onContext(auth)
  }, [auth, onContext])

  return (
    <div data-testid="sdk-response-auth-probe">
      <span data-testid="probe-authenticated">
        {String(auth.isAuthenticated)}
      </span>
      <span data-testid="probe-email">{auth.currentUserEmail ?? 'none'}</span>
      <span data-testid="probe-loading">{String(auth.isAuthLoading)}</span>
      <span data-testid="probe-signing-out">{String(auth.isSigningOut)}</span>
      <span data-testid="probe-busy">{String(auth.isAuthBusy)}</span>
      <span data-testid="probe-uncertain">
        {String(auth.isSessionUncertain)}
      </span>
      <span data-testid="probe-reason">
        {auth.sessionUncertaintyReason ?? 'none'}
      </span>
    </div>
  )
}

/**
 * 지정된 초기 세션으로 AuthProvider + SdkResponseAuthProbe를 렌더링한다.
 *
 * @param {object | null} [initialSession=null]
 */
async function renderProbe(initialSession = null) {
  const controller = getController()
  controller.setGetSessionHandler(async () => ({
    data: { session: initialSession },
    error: null,
  }))

  let latestAuth = null
  const rendered = render(
    <AuthProvider>
      <SdkResponseAuthProbe
        onContext={(ctx) => {
          latestAuth = ctx
        }}
      />
    </AuthProvider>,
  )

  await act(async () => {})
  expect(screen.getByTestId('probe-loading').textContent).toBe('false')
  expect(screen.getByTestId('probe-authenticated').textContent).toBe(
    String(Boolean(initialSession)),
  )

  return {
    ...rendered,
    controller,
    getAuth: () => latestAuth,
  }
}

/**
 * 지정된 초기 세션으로 App을 렌더링한다.
 *
 * @param {object | null} [initialSession=null]
 */
async function renderApp(initialSession = null) {
  const controller = getController()
  controller.setGetSessionHandler(async () => ({
    data: { session: initialSession },
    error: null,
  }))

  const rendered = render(<App />)
  if (initialSession) {
    await screen.findByRole('button', { name: '로그아웃' })
  } else {
    await screen.findByRole('button', { name: '로그인' })
  }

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
 * 주문 상세 페이지(/orders)로 이동해 주문 데이터와 집계를 로드해 이전 데이터 미노출 검증 기준을 마련한다.
 * 이후 인증 경합은 /orders 페이지를 유지한 채 발생시켜 라우트 언마운트가 아닌 인증 무효화를 검증한다.
 *
 * @param {ReturnType<typeof createMockSupabaseController>} controller
 */
async function loadPreviousOrdersOnApp(controller) {
  navigateToMenu('주문 상세 조회')

  const beforeCount =
    controller.getPendingSelectRequests('orders_practice').length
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
 * 이전 주문 데이터 및 주문 집계가 현재 화면에 노출되지 않았는지 검증한다.
 */
function assertNoPreviousOrderExposure() {
  expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
  expect(screen.queryByText('320,000원')).toBeNull()
  expect(screen.queryByText('전체 주문 건수')).toBeNull()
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
 * Probe에서 인증된 사용자 B의 세션 오염 위험 상태(Context=B, SDK=A, 미정산 0, Busy=false)를 구성한다.
 *
 * @param {object} sessionA
 * @param {object} sessionB
 */
async function setupContaminatedAuthenticatedProbe(sessionA, sessionB) {
  const probe = await renderProbe(null)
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
  expect(screen.getByTestId('probe-authenticated').textContent).toBe('true')

  return probe
}

/**
 * App에서 인증된 사용자 B의 세션 오염 위험 상태(Context=B, SDK=A, 미정산 0, Busy=false)를 구성한다.
 *
 * @param {object} sessionA
 * @param {object} sessionB
 */
async function setupContaminatedAuthenticatedApp(sessionA, sessionB) {
  const rendered = await renderApp(null)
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
  expect(probeHeadAttempt(controller)).toEqual({
    headConnected: true,
    headDisabled: true,
    headDelta: 0,
  })
  expect(probeDetailSelectAttempts(controller)).toEqual({
    detailTabsAbsent: true,
    customerSelectDelta: 0,
    productSelectDelta: 0,
    orderSelectDelta: 0,
  })

  return rendered
}

describe('V3.0 Phase C Step C-0E-2R-A — SDK 세션 응답 경계조건 제한적 시험 (RV-C0DB-02 / RV-C0DA-04)', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('BF-19A (RV-C0DB-02): 비인증 오염 위험 상태에서 명시적 재확인이 { data: {}, error: null }을 반환하면 위험 보호가 해제되지 않아야 한다', async () => {
    const sessionA = createMockSession(
      MOCK_USERS.authorized,
      'mock-token-bf19a-a',
    )
    const sessionB = createMockSession(
      MOCK_USERS.unauthorized,
      'mock-token-bf19a-b',
    )

    // --- 관측 1: 공개 AuthProvider + useAuth Probe ---
    const probe = await setupContaminatedAuthenticatedProbe(sessionA, sessionB)

    // 안전 로그아웃 시도 + SDK에 A 잔류 → Context 비인증(null) + 오염 위험 유지 + 미정산 0 + Busy=false 구성
    probe.controller.setGetSessionHandler(async () => ({
      data: { session: sessionA },
      error: null,
    }))
    probe.controller.setSignOutHandler(async () => {
      probe.controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })
    await act(async () => {
      await probe.getAuth().logout()
    })

    expect(probe.getAuth().isAuthBusyNow()).toBe(false)
    expect(screen.getByTestId('probe-authenticated').textContent).toBe('false')
    expect(probe.getAuth().isSessionUncertainNow()).toBe(true)
    expect(screen.getByTestId('probe-uncertain').textContent).toBe('true')

    // 4~6. 명시적 세션 재확인에서 session 속성 누락({ data: {}, error: null }) 반환
    const obsGetSessionBefore =
      probe.controller.mocks.getSession.mock.calls.length
    probe.controller.setGetSessionHandler(async () => ({
      data: {},
      error: null,
    }))
    await act(async () => {
      await probe.getAuth().reverifySession()
    })
    const obsGetSessionDelta =
      probe.controller.mocks.getSession.mock.calls.length - obsGetSessionBefore

    const probeSyncBusy = probe.getAuth().isAuthBusyNow()
    const probeAuthenticated =
      screen.getByTestId('probe-authenticated').textContent === 'true'
    const probeSyncUncertain = probe.getAuth().isSessionUncertainNow()
    const probeStateUncertain =
      screen.getByTestId('probe-uncertain').textContent === 'true'
    probe.unmount()

    // --- 관측 2: 실제 App 통합 UI · HEAD/SELECT 차단 · 정상 null 복구 검증 ---
    getController().reset()
    const { controller } = await setupContaminatedAuthenticatedApp(
      sessionA,
      sessionB,
    )

    controller.setGetSessionHandler(async () => ({
      data: { session: sessionA },
      error: null,
    }))
    controller.setSignOutHandler(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })

    expect(
      screen.getByRole('button', { name: '세션 상태 다시 확인' }),
    ).toBeTruthy()
    expect(
      screen.getByRole('button', { name: '세션 초기화 (로그아웃 재시도)' }),
    ).toBeTruthy()
    expect(probeHeadAttempt(controller)).toEqual({
      headConnected: true,
      headDisabled: true,
      headDelta: 0,
    })

    const appGetSessionBefore = controller.mocks.getSession.mock.calls.length
    controller.setGetSessionHandler(async () => ({
      data: {},
      error: null,
    }))
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: '세션 상태 다시 확인' }),
      )
    })
    const appGetSessionDelta =
      controller.mocks.getSession.mock.calls.length - appGetSessionBefore

    assertNoPreviousOrderExposure()
    const hasReverifyBtn =
      screen.queryByRole('button', { name: '세션 상태 다시 확인' }) !== null
    const hasResetLogoutBtn =
      screen.queryByRole('button', {
        name: '세션 초기화 (로그아웃 재시도)',
      }) !== null
    const headResult = probeHeadAttempt(controller)
    const detailResult = probeDetailSelectAttempts(controller)

    expect(obsGetSessionDelta).toBe(1)
    expect(appGetSessionDelta).toBe(1)
    expect(probeSyncBusy).toBe(false)
    expect(probeAuthenticated).toBe(false)
    expect(headResult.headConnected).toBe(true)

    expect({
      probeSyncUncertain,
      probeStateUncertain,
      hasReverifyBtn,
      hasResetLogoutBtn,
      headDisabled: headResult.headDisabled,
      headDelta: headResult.headDelta,
      detailTabsAbsent: detailResult.detailTabsAbsent,
      customerSelectDelta: detailResult.customerSelectDelta,
      productSelectDelta: detailResult.productSelectDelta,
      orderSelectDelta: detailResult.orderSelectDelta,
    }).toEqual({
      probeSyncUncertain: true,
      probeStateUncertain: true,
      hasReverifyBtn: true,
      hasResetLogoutBtn: true,
      headDisabled: true,
      headDelta: 0,
      detailTabsAbsent: true,
      customerSelectDelta: 0,
      productSelectDelta: 0,
      orderSelectDelta: 0,
    })

    // 정상 null 응답({ data: { session: null }, error: null }) 후 명시적 재확인 안전 복구 및 HEAD 3건 허용
    const appGetSessionBeforeRecovery =
      controller.mocks.getSession.mock.calls.length
    controller.setGetSessionHandler(async () => ({
      data: { session: null },
      error: null,
    }))
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: '세션 상태 다시 확인' }),
      )
    })
    expect(
      controller.mocks.getSession.mock.calls.length -
        appGetSessionBeforeRecovery,
    ).toBe(1)

    expect(probeHeadAttempt(controller)).toEqual({
      headConnected: true,
      headDisabled: false,
      headDelta: 3,
    })
  })

  it('BF-19B (RV-C0DB-02 / RV-C0DA-04): 안전 로그아웃 후 getSession이 { data: { session: undefined }, error: null }을 반환하면 위험 보호가 유지되어야 한다', async () => {
    const sessionA = createMockSession(
      MOCK_USERS.authorized,
      'mock-token-bf19b-a',
    )
    const sessionB = createMockSession(
      MOCK_USERS.unauthorized,
      'mock-token-bf19b-b',
    )

    // --- 관측 1: 공개 AuthProvider + useAuth Probe ---
    const probe = await setupContaminatedAuthenticatedProbe(sessionA, sessionB)

    const obsGetSessionBefore =
      probe.controller.mocks.getSession.mock.calls.length
    probe.controller.setSignOutHandler(async () => {
      probe.controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })
    probe.controller.setGetSessionHandler(async () => ({
      data: { session: undefined },
      error: null,
    }))

    let logoutReturn = null
    await act(async () => {
      logoutReturn = await probe.getAuth().logout()
    })
    const obsGetSessionDelta =
      probe.controller.mocks.getSession.mock.calls.length - obsGetSessionBefore

    expect(logoutReturn?.ok).toBe(true)
    const probeSyncBusy = probe.getAuth().isAuthBusyNow()
    const probeAuthenticated =
      screen.getByTestId('probe-authenticated').textContent === 'true'
    const probeSyncUncertain = probe.getAuth().isSessionUncertainNow()
    const probeStateUncertain =
      screen.getByTestId('probe-uncertain').textContent === 'true'
    probe.unmount()

    // --- 관측 2: 실제 App 통합 UI · HEAD/SELECT 차단 · 정상 null 복구 검증 ---
    getController().reset()
    const { controller } = await setupContaminatedAuthenticatedApp(
      sessionA,
      sessionB,
    )

    const appGetSessionBefore = controller.mocks.getSession.mock.calls.length
    controller.setSignOutHandler(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })
    controller.setGetSessionHandler(async () => ({
      data: { session: undefined },
      error: null,
    }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })
    const appGetSessionDelta =
      controller.mocks.getSession.mock.calls.length - appGetSessionBefore

    assertNoPreviousOrderExposure()
    const hasReverifyBtn =
      screen.queryByRole('button', { name: '세션 상태 다시 확인' }) !== null
    const hasResetLogoutBtn =
      screen.queryByRole('button', {
        name: '세션 초기화 (로그아웃 재시도)',
      }) !== null
    const headResult = probeHeadAttempt(controller)
    const detailResult = probeDetailSelectAttempts(controller)

    expect(obsGetSessionDelta).toBe(1)
    expect(appGetSessionDelta).toBe(1)
    expect(probeSyncBusy).toBe(false)
    expect(probeAuthenticated).toBe(false)
    expect(headResult.headConnected).toBe(true)

    expect({
      probeSyncUncertain,
      probeStateUncertain,
      hasReverifyBtn,
      hasResetLogoutBtn,
      headDisabled: headResult.headDisabled,
      headDelta: headResult.headDelta,
      detailTabsAbsent: detailResult.detailTabsAbsent,
      customerSelectDelta: detailResult.customerSelectDelta,
      productSelectDelta: detailResult.productSelectDelta,
      orderSelectDelta: detailResult.orderSelectDelta,
    }).toEqual({
      probeSyncUncertain: true,
      probeStateUncertain: true,
      hasReverifyBtn: true,
      hasResetLogoutBtn: true,
      headDisabled: true,
      headDelta: 0,
      detailTabsAbsent: true,
      customerSelectDelta: 0,
      productSelectDelta: 0,
      orderSelectDelta: 0,
    })

    // 실제 null 응답 이후 명시적 재확인으로 안전 복구 및 비인증 HEAD 3건 허용
    const appGetSessionBeforeRecovery =
      controller.mocks.getSession.mock.calls.length
    controller.setGetSessionHandler(async () => ({
      data: { session: null },
      error: null,
    }))
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: '세션 상태 다시 확인' }),
      )
    })
    expect(
      controller.mocks.getSession.mock.calls.length -
        appGetSessionBeforeRecovery,
    ).toBe(1)

    expect(probeHeadAttempt(controller)).toEqual({
      headConnected: true,
      headDisabled: false,
      headDelta: 3,
    })
  })

  it('BF-19C (RV-C0DA-04 정상 복구 대조군): 위험 상태에서 안전 로그아웃 시 실제 getSession({ data: { session: null }, error: null }) 1회 확인 후 정상 비인증 HEAD 3건을 허용한다', async () => {
    const sessionA = createMockSession(
      MOCK_USERS.authorized,
      'mock-token-bf19c-a',
    )
    const sessionB = createMockSession(
      MOCK_USERS.unauthorized,
      'mock-token-bf19c-b',
    )

    // --- 관측 1: 공개 AuthProvider + useAuth Probe ---
    const probe = await setupContaminatedAuthenticatedProbe(sessionA, sessionB)

    // 복구 단계 직전 getSession 호출 수 기록 (초기화·위험 구성 호출 제외)
    const obsGetSessionBeforeRecovery =
      probe.controller.mocks.getSession.mock.calls.length
    probe.controller.setSignOutHandler(async () => {
      probe.controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })
    probe.controller.setGetSessionHandler(async () => ({
      data: { session: null },
      error: null,
    }))
    await act(async () => {
      await probe.getAuth().logout()
    })

    const obsRecoveryGetSessionDelta =
      probe.controller.mocks.getSession.mock.calls.length -
      obsGetSessionBeforeRecovery
    expect(obsRecoveryGetSessionDelta).toBe(1)
    expect(probe.getAuth().isAuthBusyNow()).toBe(false)
    expect(screen.getByTestId('probe-authenticated').textContent).toBe('false')
    expect(probe.getAuth().isSessionUncertainNow()).toBe(false)
    expect(screen.getByTestId('probe-uncertain').textContent).toBe('false')

    // 추가 안정화 틱 이후 불필요한 반복 재확인·루프 없음 확인
    await act(async () => {})
    expect(
      probe.controller.mocks.getSession.mock.calls.length -
        obsGetSessionBeforeRecovery,
    ).toBe(1)
    probe.unmount()

    // --- 관측 2: 실제 App 통합 UI · 실제 getSession 호출 1회 · HEAD 3건 복구 검증 ---
    getController().reset()
    const { controller } = await setupContaminatedAuthenticatedApp(
      sessionA,
      sessionB,
    )

    const appGetSessionBeforeRecovery =
      controller.mocks.getSession.mock.calls.length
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

    const appRecoveryGetSessionDelta =
      controller.mocks.getSession.mock.calls.length -
      appGetSessionBeforeRecovery
    expect(appRecoveryGetSessionDelta).toBe(1)
    assertNoPreviousOrderExposure()
    expect(
      screen.queryByRole('button', { name: '세션 상태 다시 확인' }),
    ).toBeNull()
    expect(
      screen.queryByRole('button', { name: '세션 초기화 (로그아웃 재시도)' }),
    ).toBeNull()

    expect(probeDetailSelectAttempts(controller)).toEqual({
      detailTabsAbsent: true,
      customerSelectDelta: 0,
      productSelectDelta: 0,
      orderSelectDelta: 0,
    })

    expect(probeHeadAttempt(controller)).toEqual({
      headConnected: true,
      headDisabled: false,
      headDelta: 3,
    })

    await act(async () => {})
    expect(
      controller.mocks.getSession.mock.calls.length -
        appGetSessionBeforeRecovery,
    ).toBe(1)
  })

  it('BF-19D (RV-C0DB-02): 일반 로그아웃 실패 후 getSession이 { data: null, error: null }을 반환하면 정상 비인증으로 오인하지 않고 불확실 보호를 유지해야 한다', async () => {
    const sessionA = createMockSession(
      MOCK_USERS.authorized,
      'mock-token-bf19d-a',
    )

    // --- 관측 1: 공개 AuthProvider + useAuth Probe (위험 이력 없는 일반 로그아웃 실패 경로) ---
    const probe = await renderProbe(sessionA)
    expect(probe.getAuth().isSessionUncertainNow()).toBe(false)
    expect(probe.getAuth().isAuthBusyNow()).toBe(false)

    const obsGetSessionBefore =
      probe.controller.mocks.getSession.mock.calls.length
    probe.controller.setSignOutHandler(async () => ({
      error: { message: 'Failed to fetch', code: 'NETWORK' },
    }))
    probe.controller.setGetSessionHandler(async () => ({
      data: null,
      error: null,
    }))
    await act(async () => {
      await probe.getAuth().logout()
    })
    const obsGetSessionDelta =
      probe.controller.mocks.getSession.mock.calls.length - obsGetSessionBefore

    const probeSyncBusy = probe.getAuth().isAuthBusyNow()
    const probeSyncUncertain = probe.getAuth().isSessionUncertainNow()
    const probeStateUncertain =
      screen.getByTestId('probe-uncertain').textContent === 'true'
    const probeAuthenticated =
      screen.getByTestId('probe-authenticated').textContent === 'true'
    probe.unmount()

    // --- 관측 2: 실제 App 통합 UI · 정상 null 오인 금지 · HEAD/SELECT 차단 · 안전 복구 검증 ---
    getController().reset()
    const { controller } = await renderApp(sessionA)
    await loadPreviousOrdersOnApp(controller)

    const appGetSessionBefore = controller.mocks.getSession.mock.calls.length
    controller.setSignOutHandler(async () => ({
      error: { message: 'Failed to fetch', code: 'NETWORK' },
    }))
    controller.setGetSessionHandler(async () => ({
      data: null,
      error: null,
    }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })
    const appGetSessionDelta =
      controller.mocks.getSession.mock.calls.length - appGetSessionBefore

    assertNoPreviousOrderExposure()
    const misclassifiedAsCleanLocalLogout =
      screen.queryByText('로컬 세션 종료 확인') !== null
    const hasReverifyBtn =
      screen.queryByRole('button', { name: '세션 상태 다시 확인' }) !== null
    const headResult = probeHeadAttempt(controller)
    const detailResult = probeDetailSelectAttempts(controller)

    expect(obsGetSessionDelta).toBe(1)
    expect(appGetSessionDelta).toBe(1)
    expect(probeSyncBusy).toBe(false)
    expect(headResult.headConnected).toBe(true)

    expect({
      probeSyncUncertain,
      probeStateUncertain,
      probeAuthenticated,
      misclassifiedAsCleanLocalLogout,
      hasReverifyBtn,
      headDisabled: headResult.headDisabled,
      headDelta: headResult.headDelta,
      detailTabsAbsent: detailResult.detailTabsAbsent,
      customerSelectDelta: detailResult.customerSelectDelta,
      productSelectDelta: detailResult.productSelectDelta,
      orderSelectDelta: detailResult.orderSelectDelta,
    }).toEqual({
      probeSyncUncertain: true,
      probeStateUncertain: true,
      probeAuthenticated: true,
      misclassifiedAsCleanLocalLogout: false,
      hasReverifyBtn: true,
      headDisabled: true,
      headDelta: 0,
      detailTabsAbsent: true,
      customerSelectDelta: 0,
      productSelectDelta: 0,
      orderSelectDelta: 0,
    })

    // 정상 SDK null 응답 및 안전 로그아웃 이후 정상 비인증 HEAD 3건 복구 확인
    controller.setGetSessionHandler(async () => ({
      data: { session: null },
      error: null,
    }))
    controller.setSignOutHandler(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })
    const recoveryLogoutBtn =
      screen.queryByRole('button', { name: '세션 초기화 (로그아웃 재시도)' }) ??
      screen.getByRole('button', { name: '로그아웃' })
    await act(async () => {
      fireEvent.click(recoveryLogoutBtn)
    })

    expect(probeHeadAttempt(controller)).toEqual({
      headConnected: true,
      headDisabled: false,
      headDelta: 3,
    })
  })
})
