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
const MOCK_SECRET_SENTINEL_BF15B = 'MOCK_SECRET_SENTINEL_RESIDUAL_BF15B'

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
 * 공개 useAuth 인터페이스를 통해 인증 Context의 동기 Ref 및 렌더링 상태를 관측하는 시험용 소비자.
 *
 * @param {{ onContext: (ctx: object) => void }} props
 */
function ResidualAuthObserver({ onContext }) {
  const auth = useAuth()

  useEffect(() => {
    onContext(auth)
  }, [auth, onContext])

  return (
    <div data-testid="residual-auth-observer">
      <span data-testid="res-authenticated">{String(auth.isAuthenticated)}</span>
      <span data-testid="res-email">{auth.currentUserEmail ?? 'none'}</span>
      <span data-testid="res-loading">{String(auth.isAuthLoading)}</span>
      <span data-testid="res-submitting">{String(auth.isAuthSubmitting)}</span>
      <span data-testid="res-signing-out">{String(auth.isSigningOut)}</span>
      <span data-testid="res-uncertain">{String(auth.isSessionUncertain)}</span>
      <span data-testid="res-reason">
        {auth.sessionUncertaintyReason ?? 'none'}
      </span>
      <span data-testid="res-version">{String(auth.sessionVersion)}</span>
    </div>
  )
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
 * 비로그인 초기 상태의 AuthProvider + ResidualAuthObserver를 렌더링한다.
 */
async function renderAnonymousObserver() {
  const controller = getController()
  controller.setGetSessionHandler(async () => ({
    data: { session: null },
    error: null,
  }))

  let latestAuth = null
  const rendered = render(
    <AuthProvider>
      <ResidualAuthObserver
        onContext={(ctx) => {
          latestAuth = ctx
        }}
      />
    </AuthProvider>,
  )

  await act(async () => {})
  expect(screen.getByTestId('res-loading').textContent).toBe('false')
  expect(screen.getByTestId('res-authenticated').textContent).toBe('false')

  return {
    ...rendered,
    controller,
    getAuth: () => latestAuth,
  }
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

describe('V3.0 Phase C Step C-0A — 잔여 인증 경계조건 재현 시험 (RV-BF-06 / RV-BF-07)', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('BF-14 (RV-BF-06): 미정산 이전 로그인 A가 존재하는 불확실 상태에서 외부 SIGNED_OUT 도착 시 불확실 제한이 조기 해제되지 않아야 한다', async () => {
    const sessionA = createMockSession(
      MOCK_USERS.authorized,
      'mock-token-bf14-a',
    )
    const sessionB = createMockSession(
      MOCK_USERS.unauthorized,
      'mock-token-bf14-b',
    )

    // --- 관측 1: 공개 AuthProvider + useAuth()로 동기 Ref 및 렌더링 상태 직접 확인 ---
    const observer = await renderAnonymousObserver()
    const obsController = observer.controller
    expect(obsController.mocks.signInWithPassword).toHaveBeenCalledTimes(0)

    const obsLoginDeferredA = createDeferred()
    obsController.setSignInHandler(() => obsLoginDeferredA.promise)

    let obsLoginASettled = false
    let obsLoginPromiseA = null
    await act(async () => {
      obsLoginPromiseA = observer
        .getAuth()
        .login(MOCK_USERS.authorized.email, MOCK_DUMMY_CREDENTIAL)
      obsLoginPromiseA.finally(() => {
        obsLoginASettled = true
      })
    })
    expect(obsController.mocks.signInWithPassword).toHaveBeenCalledTimes(1)
    expect(obsLoginASettled).toBe(false)

    // 외부 사용자 B 인증 확정 → 로그인 A 대체(superseded), 미정산 상태 유지
    await act(async () => {
      obsController.emitAuthEvent('SIGNED_IN', sessionB)
    })
    expect(screen.getByTestId('res-email').textContent).toBe(
      MOCK_USERS.unauthorized.email,
    )
    expect(obsLoginASettled).toBe(false)

    // 지연 SIGNED_IN(A) 도착 → AMBIGUOUS_LATE_SIGNED_IN 불확실 상태 진입
    await act(async () => {
      obsController.emitAuthEvent('SIGNED_IN', sessionA)
    })
    expect(observer.getAuth().isSessionUncertainNow()).toBe(true)
    expect(screen.getByTestId('res-uncertain').textContent).toBe('true')
    expect(screen.getByTestId('res-reason').textContent).toBe(
      'AMBIGUOUS_LATE_SIGNED_IN',
    )
    expect(obsLoginASettled).toBe(false)

    // 핵심 트리거: A가 여전히 미정산인 상태에서 외부 SIGNED_OUT(null) 도착
    obsController.setGetSessionHandler(async () => ({
      data: { session: null },
      error: null,
    }))
    await act(async () => {
      obsController.emitAuthEvent('SIGNED_OUT', null)
    })

    const obsSyncUncertainAfterSignOut = observer
      .getAuth()
      .isSessionUncertainNow()
    const obsStateUncertainAfterSignOut =
      screen.getByTestId('res-uncertain').textContent === 'true'
    const obsLoginStillUnsettledAtSignOut = !obsLoginASettled

    // 관측 1 정리 (미정산 Deferred 누수 방지)
    observer.unmount()
    await act(async () => {
      obsLoginDeferredA.resolve({
        data: { session: null, user: null },
        error: { message: 'Failed to fetch' },
      })
      await obsLoginPromiseA
    })

    // --- 관측 2: 실제 App 통합 UI · HEAD 보호 · 복구 흐름 검증 ---
    getController().reset()
    const { controller } = await renderAnonymousApp()
    expect(controller.mocks.signInWithPassword).toHaveBeenCalledTimes(0)
    expect(controller.getPendingHeadRequests()).toHaveLength(0)

    const loginDeferredA = createDeferred()
    let appLoginASettled = false
    controller.setSignInHandler(() =>
      loginDeferredA.promise.finally(() => {
        appLoginASettled = true
      }),
    )

    // 1. 비로그인 상태에서 사용자 A 로그인 요청 시작 및 보류
    const form = fillLoginForm(
      MOCK_USERS.authorized.email,
      MOCK_DUMMY_CREDENTIAL,
    )
    await act(async () => {
      fireEvent.submit(form)
    })
    expect(controller.mocks.signInWithPassword).toHaveBeenCalledTimes(1)
    expect(appLoginASettled).toBe(false)

    // 2~3. 외부 사용자 B의 SIGNED_IN 이벤트 발생 및 A 미정산 상태 확인
    await act(async () => {
      controller.emitAuthEvent('SIGNED_IN', sessionB)
    })
    expect(screen.getByRole('button', { name: '로그아웃' })).toBeTruthy()
    expect(appLoginASettled).toBe(false)

    // 4~6. 지연 SIGNED_IN(A) 발생 → 인증 불확실 상태 진입 및 /security HEAD 차단 확인
    await act(async () => {
      controller.emitAuthEvent('SIGNED_IN', sessionA)
    })
    expect(screen.getByText('인증 이벤트 경합 감지')).toBeTruthy()
    navigateToMenu('보안 시험 (HEAD)')
    expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()

    const headBeforeTrigger = controller.getPendingHeadRequests().length
    const headBtnBeforeSignOut = screen.getByRole('button', {
      name: 'API 연결 시험 실행',
    })
    expect(headBtnBeforeSignOut.disabled).toBe(true)
    fireEvent.click(headBtnBeforeSignOut)
    expect(controller.getPendingHeadRequests().length - headBeforeTrigger).toBe(
      0,
    )

    // 7. A 로그인 Promise가 여전히 미정산인 상태에서 외부 SIGNED_OUT(null) 발생
    expect(appLoginASettled).toBe(false)
    controller.setGetSessionHandler(async () => ({
      data: { session: null },
      error: null,
    }))
    await act(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
    })

    // 8~9. 동기 Ref, 렌더링 불확실 복구 UI, HEAD 버튼 보호 상태 및 신규 요청 증가량 확인
    const headBtnAfterSignOut = screen.getByRole('button', {
      name: 'API 연결 시험 실행',
    })
    const headBtnConnected = headBtnAfterSignOut.isConnected
    const headDisabledAfterSignOut = headBtnAfterSignOut.disabled
    const appHasResetLogoutBtn =
      screen.queryByRole('button', {
        name: '세션 초기화 (로그아웃 재시도)',
      }) !== null
    const appHasReverifyBtn =
      screen.queryByRole('button', { name: '세션 상태 다시 확인' }) !== null

    const headCountBeforeClick = controller.getPendingHeadRequests().length
    fireEvent.click(headBtnAfterSignOut)
    const headDeltaAfterSignOut =
      controller.getPendingHeadRequests().length - headCountBeforeClick

    expect(obsLoginStillUnsettledAtSignOut).toBe(true)
    expect(appLoginASettled).toBe(false)
    expect(headBtnConnected).toBe(true)

    expect({
      obsSyncUncertainAfterSignOut,
      obsStateUncertainAfterSignOut,
      appHasResetLogoutBtn,
      appHasReverifyBtn,
      headDisabledAfterSignOut,
      headDeltaAfterSignOut,
    }).toEqual({
      obsSyncUncertainAfterSignOut: true,
      obsStateUncertainAfterSignOut: true,
      appHasResetLogoutBtn: true,
      appHasReverifyBtn: true,
      headDisabledAfterSignOut: true,
      headDeltaAfterSignOut: 0,
    })

    // 10~11. 이전 작업 정산 이후 안전 로그아웃으로 정상 비인증 복구 및 HEAD 3건 허용 확인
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
    expect(appLoginASettled).toBe(true)

    controller.setGetSessionHandler(async () => ({
      data: { session: null },
      error: null,
    }))
    controller.setSignOutHandler(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: '세션 초기화 (로그아웃 재시도)' }),
      )
    })

    const recoveredHeadBtn = screen.getByRole('button', {
      name: 'API 연결 시험 실행',
    })
    expect(recoveredHeadBtn.disabled).toBe(false)
    const headCountBeforeRecoveredClick =
      controller.getPendingHeadRequests().length
    fireEvent.click(recoveredHeadBtn)
    expect(
      controller.getPendingHeadRequests().length -
        headCountBeforeRecoveredClick,
    ).toBe(3)
  })

  it('BF-15A1 (RV-BF-07): 미정산 이전 로그인 A가 남아 있는 상태에서 로그아웃 실패 후 getSession이 기존 사용자 B를 반환해도 불확실 상태가 조기 해제되지 않아야 한다', async () => {
    const sessionA = createMockSession(
      MOCK_USERS.authorized,
      'mock-token-bf15a1-a',
    )
    const sessionB = createMockSession(
      MOCK_USERS.unauthorized,
      'mock-token-bf15a1-b',
    )

    // --- 관측 1: 공개 AuthProvider + useAuth() 동기 Ref 및 상태 확인 ---
    const observer = await renderAnonymousObserver()
    const obsController = observer.controller
    const obsLoginDeferredA = createDeferred()
    obsController.setSignInHandler(() => obsLoginDeferredA.promise)

    let obsLoginASettled = false
    let obsLoginPromiseA = null
    await act(async () => {
      obsLoginPromiseA = observer
        .getAuth()
        .login(MOCK_USERS.authorized.email, MOCK_DUMMY_CREDENTIAL)
      obsLoginPromiseA.finally(() => {
        obsLoginASettled = true
      })
    })
    await act(async () => {
      obsController.emitAuthEvent('SIGNED_IN', sessionB)
    })
    await act(async () => {
      obsController.emitAuthEvent('SIGNED_IN', sessionA)
    })
    expect(observer.getAuth().isSessionUncertainNow()).toBe(true)
    expect(obsLoginASettled).toBe(false)

    obsController.setSignOutHandler(async () => ({
      error: { message: 'Failed to fetch', code: 'NETWORK' },
    }))
    obsController.setGetSessionHandler(async () => ({
      data: { session: sessionB },
      error: null,
    }))
    await act(async () => {
      await observer.getAuth().logout()
    })

    const obsSyncUncertainAfterFail = observer
      .getAuth()
      .isSessionUncertainNow()
    const obsStateUncertainAfterFail =
      screen.getByTestId('res-uncertain').textContent === 'true'
    const obsLoginStillUnsettled = !obsLoginASettled

    observer.unmount()
    await act(async () => {
      obsLoginDeferredA.resolve({
        data: { session: null, user: null },
        error: { message: 'Failed to fetch' },
      })
      await obsLoginPromiseA
    })

    // --- 관측 2: 실제 App 통합 UI · HEAD 및 상세 조회 차단 · 복구 검증 ---
    getController().reset()
    const { controller } = await renderAnonymousApp()
    const loginDeferredA = createDeferred()
    let appLoginASettled = false
    controller.setSignInHandler(() =>
      loginDeferredA.promise.finally(() => {
        appLoginASettled = true
      }),
    )

    // 1~4. 로그인 A 보류 → 외부 SIGNED_IN(B) → 지연 SIGNED_IN(A) → 불확실 진입(A 미정산 유지)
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
    await act(async () => {
      controller.emitAuthEvent('SIGNED_IN', sessionA)
    })
    navigateToMenu('고객 상세 조회')
    expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
    expect(appLoginASettled).toBe(false)

    // 5~7. 로그아웃 실패(네트워크 오류) + 후속 getSession이 기존 사용자 B 정상 세션 반환
    controller.setSignOutHandler(async () => ({
      error: { message: 'Failed to fetch', code: 'NETWORK' },
    }))
    controller.setGetSessionHandler(async () => ({
      data: { session: sessionB },
      error: null,
    }))

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })

    // 8~9. 불확실 상태 조기 해제 방지 및 HEAD·상세 데이터 신규 요청 차단 확인 (/customers 유지 상태에서 검증)
    const hasUncertainNotice =
      screen.queryByText('인증 상태 확인 필요') !== null
    const detailBtn = screen.queryByRole('button', { name: '데이터 조회' })
    const customerTabAbsent = detailBtn === null
    const detailBtnAbsent = detailBtn === null

    const selectCountBefore =
      controller.getPendingSelectRequests('customers_practice').length
    if (detailBtn !== null) {
      fireEvent.click(detailBtn)
    }
    const detailSelectDelta =
      controller.getPendingSelectRequests('customers_practice').length -
      selectCountBefore

    navigateToMenu('보안 시험 (HEAD)')
    const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
    const headDisabled = headBtn.disabled
    const headCountBefore = controller.getPendingHeadRequests().length
    fireEvent.click(headBtn)
    const headDelta =
      controller.getPendingHeadRequests().length - headCountBefore

    expect(obsLoginStillUnsettled).toBe(true)
    expect(appLoginASettled).toBe(false)

    expect({
      obsSyncUncertainAfterFail,
      obsStateUncertainAfterFail,
      hasUncertainNotice,
      customerTabAbsent,
      detailBtnAbsent,
      detailSelectDelta,
      headDisabled,
      headDelta,
    }).toEqual({
      obsSyncUncertainAfterFail: true,
      obsStateUncertainAfterFail: true,
      hasUncertainNotice: true,
      customerTabAbsent: true,
      detailBtnAbsent: true,
      detailSelectDelta: 0,
      headDisabled: true,
      headDelta: 0,
    })

    // 10. 미정산 작업 정산 및 명시적 세션 재확인 후 정상 조회 복구 확인
    await act(async () => {
      loginDeferredA.resolve({
        data: { session: null, user: null },
        error: { message: 'Failed to fetch' },
      })
    })
    expect(appLoginASettled).toBe(true)

    controller.setGetSessionHandler(async () => ({
      data: { session: sessionB },
      error: null,
    }))
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: '세션 상태 다시 확인' }),
      )
    })

    expect(screen.queryByText('인증 상태 확인 필요')).toBeNull()
    expect(
      screen.getByRole('button', { name: 'API 연결 시험 실행' }).disabled,
    ).toBe(false)
    navigateToMenu('고객 상세 조회')
    const recoveredDetailBtn = screen.getByRole('button', {
      name: '데이터 조회',
    })
    expect(recoveredDetailBtn).toBeTruthy()
    const selectBeforeRecovered =
      controller.getPendingSelectRequests('customers_practice').length
    fireEvent.click(recoveredDetailBtn)
    expect(
      controller.getPendingSelectRequests('customers_practice').length -
        selectBeforeRecovered,
    ).toBe(1)
  })

  it('BF-15A2 (RV-BF-07): 미정산 이전 로그인 A가 남아 있는 상태에서 로그아웃 실패 후 getSession이 null을 반환해도 불확실 비인증 상태가 유지되어야 한다', async () => {
    const sessionA = createMockSession(
      MOCK_USERS.authorized,
      'mock-token-bf15a2-a',
    )
    const sessionB = createMockSession(
      MOCK_USERS.unauthorized,
      'mock-token-bf15a2-b',
    )

    // --- 관측 1: 공개 AuthProvider + useAuth() 동기 Ref 및 비인증 상태 확인 ---
    const observer = await renderAnonymousObserver()
    const obsController = observer.controller
    const obsLoginDeferredA = createDeferred()
    obsController.setSignInHandler(() => obsLoginDeferredA.promise)

    let obsLoginASettled = false
    let obsLoginPromiseA = null
    await act(async () => {
      obsLoginPromiseA = observer
        .getAuth()
        .login(MOCK_USERS.authorized.email, MOCK_DUMMY_CREDENTIAL)
      obsLoginPromiseA.finally(() => {
        obsLoginASettled = true
      })
    })
    await act(async () => {
      obsController.emitAuthEvent('SIGNED_IN', sessionB)
    })
    await act(async () => {
      obsController.emitAuthEvent('SIGNED_IN', sessionA)
    })
    expect(observer.getAuth().isSessionUncertainNow()).toBe(true)
    expect(obsLoginASettled).toBe(false)

    obsController.setSignOutHandler(async () => ({
      error: { message: 'Failed to fetch', code: 'NETWORK' },
    }))
    obsController.setGetSessionHandler(async () => ({
      data: { session: null },
      error: null,
    }))
    await act(async () => {
      await observer.getAuth().logout()
    })

    const obsSyncUncertainAfterNull = observer
      .getAuth()
      .isSessionUncertainNow()
    const obsStateUncertainAfterNull =
      screen.getByTestId('res-uncertain').textContent === 'true'
    const obsAuthenticatedAfterNull =
      screen.getByTestId('res-authenticated').textContent === 'true'
    const obsLoginStillUnsettled = !obsLoginASettled

    observer.unmount()
    await act(async () => {
      obsLoginDeferredA.resolve({
        data: { session: null, user: null },
        error: { message: 'Failed to fetch' },
      })
      await obsLoginPromiseA
    })

    // --- 관측 2: 실제 App 통합 UI · 불확실 비인증 vs 정상 비인증 구분 · 복구 검증 ---
    getController().reset()
    const { controller } = await renderAnonymousApp()
    const loginDeferredA = createDeferred()
    let appLoginASettled = false
    controller.setSignInHandler(() =>
      loginDeferredA.promise.finally(() => {
        appLoginASettled = true
      }),
    )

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
    await act(async () => {
      controller.emitAuthEvent('SIGNED_IN', sessionA)
    })
    navigateToMenu('고객 상세 조회')
    expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
    expect(appLoginASettled).toBe(false)

    controller.setSignOutHandler(async () => ({
      error: { message: 'Failed to fetch', code: 'NETWORK' },
    }))
    controller.setGetSessionHandler(async () => ({
      data: { session: null },
      error: null,
    }))

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })

    // Context session null + 불확실 상태: ProtectedRoute에서 상세 조회 차단 및 불확실 복구 배너 유지
    const isAnonRestrictedUi =
      screen.queryByText('로그아웃 이후 (비로그인)') !== null &&
      screen.queryByRole('button', { name: '데이터 조회' }) === null
    const detailTabAbsent =
      screen.queryByRole('button', { name: '데이터 조회' }) === null
    const hasResetLogoutBtn =
      screen.queryByRole('button', {
        name: '세션 초기화 (로그아웃 재시도)',
      }) !== null
    const hasReverifyBtn =
      screen.queryByRole('button', { name: '세션 상태 다시 확인' }) !== null

    navigateToMenu('보안 시험 (HEAD)')
    const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
    const headDisabled = headBtn.disabled
    const headCountBefore = controller.getPendingHeadRequests().length
    fireEvent.click(headBtn)
    const headDelta =
      controller.getPendingHeadRequests().length - headCountBefore

    expect(obsLoginStillUnsettled).toBe(true)
    expect(appLoginASettled).toBe(false)
    expect(obsAuthenticatedAfterNull).toBe(false)
    expect(isAnonRestrictedUi).toBe(true)
    expect(detailTabAbsent).toBe(true)

    expect({
      obsSyncUncertainAfterNull,
      obsStateUncertainAfterNull,
      hasResetLogoutBtn,
      hasReverifyBtn,
      headDisabled,
      headDelta,
    }).toEqual({
      obsSyncUncertainAfterNull: true,
      obsStateUncertainAfterNull: true,
      hasResetLogoutBtn: true,
      hasReverifyBtn: true,
      headDisabled: true,
      headDelta: 0,
    })

    // 작업 정산 후 명시적 복구 → 정상 비인증 HEAD 시험 3건 복구 확인
    await act(async () => {
      loginDeferredA.resolve({
        data: { session: null, user: null },
        error: { message: 'Failed to fetch' },
      })
    })
    expect(appLoginASettled).toBe(true)

    controller.setGetSessionHandler(async () => ({
      data: { session: null },
      error: null,
    }))
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: '세션 상태 다시 확인' }),
      )
    })

    const recoveredHeadBtn = screen.getByRole('button', {
      name: 'API 연결 시험 실행',
    })
    expect(recoveredHeadBtn.disabled).toBe(false)
    const headCountBeforeRecovered = controller.getPendingHeadRequests().length
    fireEvent.click(recoveredHeadBtn)
    expect(
      controller.getPendingHeadRequests().length - headCountBeforeRecovered,
    ).toBe(3)
  })

  it('BF-15B (RV-BF-07): 로그아웃 보류 중 이전 로그인 A가 성공하고 signOut이 실패해 getSession이 A를 반환해도 A를 정상 인증 사용자로 오채택하지 않아야 한다', async () => {
    const sessionA = createMockSession(
      MOCK_USERS.authorized,
      'mock-token-bf15b-a',
    )
    const sessionB = createMockSession(
      MOCK_USERS.unauthorized,
      'mock-token-bf15b-b',
    )

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

    // --- 관측 1: 공개 AuthProvider + useAuth() 동기 Ref 및 오채택 여부 확인 ---
    const observer = await renderAnonymousObserver()
    const obsController = observer.controller
    const obsLoginDeferredA = createDeferred()
    obsController.setSignInHandler(() => obsLoginDeferredA.promise)

    let obsLoginPromiseA = null
    await act(async () => {
      obsLoginPromiseA = observer
        .getAuth()
        .login(MOCK_USERS.authorized.email, MOCK_DUMMY_CREDENTIAL)
    })
    await act(async () => {
      obsController.emitAuthEvent('SIGNED_IN', sessionB)
    })

    const obsSignOutDeferred = createDeferred()
    obsController.setSignOutHandler(() => obsSignOutDeferred.promise)
    let obsLogoutPromise = null
    await act(async () => {
      obsLogoutPromise = observer.getAuth().logout()
    })
    expect(screen.getByTestId('res-signing-out').textContent).toBe('true')

    // 로그아웃 보류 중 구 로그인 A 성공 + SDK 세션 저장 상태에 A 잔류
    obsController.setGetSessionHandler(async () => ({
      data: { session: sessionA },
      error: null,
    }))
    await act(async () => {
      obsLoginDeferredA.resolve({
        data: { session: sessionA, user: sessionA.user },
        error: null,
      })
      await obsLoginPromiseA
    })

    // signOutDeferred를 네트워크 오류로 완료 → getSession()은 A 반환
    await act(async () => {
      obsSignOutDeferred.resolve({
        error: {
          message: `Failed to fetch (${MOCK_SECRET_SENTINEL_BF15B})`,
          code: 'NETWORK',
        },
      })
      await obsLogoutPromise
    })

    const obsSyncUncertain = observer.getAuth().isSessionUncertainNow()
    const obsStateUncertain =
      screen.getByTestId('res-uncertain').textContent === 'true'
    const obsEmailAfterFail = screen.getByTestId('res-email').textContent
    const obsAdoptedUserAWithoutProtection =
      obsEmailAfterFail === MOCK_USERS.authorized.email && !obsSyncUncertain

    observer.unmount()

    // --- 관측 2: 실제 App 통합 UI · 이전 주문/집계 및 민감정보 미노출 · 차단 및 복구 검증 ---
    getController().reset()
    const { controller } = await renderAnonymousApp()
    const loginDeferredA = createDeferred()
    controller.setSignInHandler(() => loginDeferredA.promise)

    // 1~2. 사용자 A 로그인 보류 → 외부 SIGNED_IN(B)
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

    // 이전 주문 및 집계 데이터를 /orders 화면에 로드해 페이지 유지 상태에서 인증 무효화를 검증
    navigateToMenu('주문 상세 조회')
    fireEvent.click(screen.getByRole('button', { name: '데이터 조회' }))
    const initialOrderReq =
      controller.getPendingSelectRequests('orders_practice')[0]
    await act(async () => {
      initialOrderReq.deferred.resolve({
        data: MOCK_FIXTURES.orders,
        error: null,
        status: 200,
      })
    })
    expect(screen.getByText('[MOCK] 김시험')).toBeTruthy()
    expect(screen.getByText('320,000원')).toBeTruthy()
    expect(screen.getByText('전체 주문 건수')).toBeTruthy()

    // 3. 사용자 B 로그아웃 시작 및 signOutDeferred 보류 (/orders 유지 상태)
    const signOutDeferred = createDeferred()
    controller.setSignOutHandler(() => signOutDeferred.promise)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })
    expect(screen.getByRole('button', { name: '로그아웃 중...' })).toBeTruthy()
    expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
    expect(screen.queryByText('320,000원')).toBeNull()
    expect(screen.queryByText('전체 주문 건수')).toBeNull()

    // 4~5. 로그아웃 보류 중 이전 로그인 A 성공 완료 + SDK 세션 저장 상태에 A 잔류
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

    // 6~7. signOutDeferred를 네트워크 오류로 완료 → 후속 getSession()이 A 반환
    await act(async () => {
      signOutDeferred.resolve({
        error: {
          message: `Failed to fetch (${MOCK_SECRET_SENTINEL_BF15B})`,
          code: 'NETWORK',
        },
      })
    })

    // 10. 이전 주문·집계 데이터 및 인증 오류 민감정보 미노출 확인 (/orders 유지 상태)
    expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
    expect(screen.queryByText('320,000원')).toBeNull()
    expect(screen.queryByText('전체 주문 건수')).toBeNull()
    expect(document.body.textContent ?? '').not.toContain(
      MOCK_SECRET_SENTINEL_BF15B,
    )
    const allConsoleOutput = [
      ...errorSpy.mock.calls,
      ...warnSpy.mock.calls,
      ...logSpy.mock.calls,
    ]
      .flat()
      .map((item) => String(item))
      .join(' ')
    expect(allConsoleOutput).not.toContain(MOCK_SECRET_SENTINEL_BF15B)

    // 8~9. 이전 사용자 A 자동 허용 차단, 인증 불확실 상태 및 HEAD·상세 조회 제한 확인
    const hasUncertainNotice =
      screen.queryByText('인증 상태 확인 필요') !== null
    const orderDetailBtn = screen.queryByRole('button', { name: '데이터 조회' })
    const detailTabAbsent = orderDetailBtn === null
    const orderDetailBtnAbsent = orderDetailBtn === null

    const orderSelectBefore =
      controller.getPendingSelectRequests('orders_practice').length
    if (orderDetailBtn !== null) {
      fireEvent.click(orderDetailBtn)
    }
    const orderSelectDelta =
      controller.getPendingSelectRequests('orders_practice').length -
      orderSelectBefore

    navigateToMenu('보안 시험 (HEAD)')
    const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
    const headDisabled = headBtn.disabled
    const headCountBefore = controller.getPendingHeadRequests().length
    fireEvent.click(headBtn)
    const headDelta =
      controller.getPendingHeadRequests().length - headCountBefore

    expect({
      obsSyncUncertain,
      obsStateUncertain,
      obsAdoptedUserAWithoutProtection,
      hasUncertainNotice,
      detailTabAbsent,
      orderDetailBtnAbsent,
      orderSelectDelta,
      headDisabled,
      headDelta,
    }).toEqual({
      obsSyncUncertain: true,
      obsStateUncertain: true,
      obsAdoptedUserAWithoutProtection: false,
      hasUncertainNotice: true,
      detailTabAbsent: true,
      orderDetailBtnAbsent: true,
      orderSelectDelta: 0,
      headDisabled: true,
      headDelta: 0,
    })

    // 11. 안전한 명시적 로그아웃 복구 이후 정상 비인증 HEAD 3건 동작 확인
    controller.setGetSessionHandler(async () => ({
      data: { session: null },
      error: null,
    }))
    controller.setSignOutHandler(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })
    const safeRecoveryBtn =
      screen.queryByRole('button', { name: '세션 초기화 (로그아웃 재시도)' }) ??
      screen.getByRole('button', { name: '로그아웃' })
    await act(async () => {
      fireEvent.click(safeRecoveryBtn)
    })

    const recoveredHeadBtn = screen.getByRole('button', {
      name: 'API 연결 시험 실행',
    })
    expect(recoveredHeadBtn.disabled).toBe(false)
    const headCountBeforeRecovered = controller.getPendingHeadRequests().length
    fireEvent.click(recoveredHeadBtn)
    expect(
      controller.getPendingHeadRequests().length - headCountBeforeRecovered,
    ).toBe(3)
  })
})
