import { StrictMode, useEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import {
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

const MOCK_SECRET_SENTINEL_MESSAGE = 'MOCK_SECRET_SENTINEL_MESSAGE'
const MOCK_SECRET_SENTINEL_CODE = 'MOCK_SECRET_SENTINEL_CODE'
const MOCK_TEST_CREDENTIAL = 'mock-dummy-credential-only'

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
 * AuthProvider 내부 컨텍스트 값을 테스트 하네스 외부로 안전하게 전달하는 보조 컴포넌트.
 *
 * @param {{ onContext: (ctx: object) => void }} props
 */
function AuthHarness({ onContext }) {
  const auth = useAuth()

  useEffect(() => {
    onContext(auth)
  }, [auth, onContext])

  return (
    <div data-testid="auth-harness">
      <span data-testid="auth-loading">{String(auth.isAuthLoading)}</span>
      <span data-testid="auth-submitting">{String(auth.isAuthSubmitting)}</span>
      <span data-testid="auth-signing-out">{String(auth.isSigningOut)}</span>
      <span data-testid="auth-busy">{String(auth.isAuthBusy)}</span>
      <span data-testid="auth-authenticated">
        {String(auth.isAuthenticated)}
      </span>
      <span data-testid="auth-email">{auth.currentUserEmail ?? 'none'}</span>
      <span data-testid="auth-version">{String(auth.sessionVersion)}</span>
      <span data-testid="auth-uncertain">{String(auth.isSessionUncertain)}</span>
      <span data-testid="auth-was-logged-out">{String(auth.wasLoggedOut)}</span>
    </div>
  )
}

/**
 * 지정 인증 사용자로 로그인된 초기 상태의 App을 렌더링한다.
 */
async function renderAuthenticatedApp() {
  const controller = getController()
  const authSession = createMockSession(
    MOCK_USERS.authorized,
    'mock-token-ctx-auth',
  )

  controller.setGetSessionHandler(async () => ({
    data: { session: authSession },
    error: null,
  }))

  const rendered = render(<App />)
  await screen.findByRole('button', { name: '로그아웃' })

  return { ...rendered, controller, authSession }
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
 * 로그인 폼에 가상 이메일·가상 비밀번호 문자열을 입력하고 제출한다.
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
 * 상단 주요 페이지 메뉴의 링크를 클릭해 대상 Hash 라우트로 이동한다.
 *
 * @param {'홈 (인증)' | '고객 상세 조회' | '상품 상세 조회' | '주문 상세 조회' | '보안 시험 (HEAD)'} linkLabel
 */
function navigateToMenu(linkLabel) {
  const nav = screen.getByRole('navigation', { name: '주요 페이지 메뉴' })
  fireEvent.click(within(nav).getByRole('link', { name: linkLabel }))
}

describe('Phase B+ 신규 인증 Context 보호 기능 자동화 시험 (AUTH-CTX-01~06)', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('AUTH-CTX-01: AuthProvider 외부에서 useAuth 호출 시 인증정보가 포함되지 않은 명확한 오류를 발생시킨다', () => {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})

    function OutsideProviderConsumer() {
      useAuth()
      return <div>unreachable</div>
    }

    let caughtError = null
    try {
      render(<OutsideProviderConsumer />)
    } catch (err) {
      caughtError = err
    }

    expect(caughtError).toBeInstanceOf(Error)
    expect(caughtError.message).toBe(
      'useAuth는 AuthProvider 내부에서만 사용할 수 있습니다.',
    )
    expect(caughtError.message).not.toMatch(
      /password|token|jwt|secret|apikey|bearer|@/i,
    )
    consoleErrorSpy.mockRestore()
  })

  describe('AUTH-CTX-02: 동기 무효화 리스너 등록·예외 격리·해제·StrictMode 수명주기', () => {
    it('AUTH-CTX-02A: 다중 무효화 리스너가 모두 정상 호출되며 호출 시점에 동기 sessionVersionRef가 이미 갱신되어 있다', async () => {
      const controller = getController()
      const authSession = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-02a',
      )
      controller.setGetSessionHandler(async () => ({
        data: { session: authSession },
        error: null,
      }))

      let latestAuth = null
      render(
        <AuthProvider>
          <AuthHarness
            onContext={(ctx) => {
              latestAuth = ctx
            }}
          />
        </AuthProvider>,
      )

      await act(async () => {})
      expect(screen.getByTestId('auth-loading').textContent).toBe('false')
      const initialVersion = latestAuth.getCurrentSessionVersion()

      const records1 = []
      const records2 = []
      const unsub1 = latestAuth.registerInvalidationListener((payload) => {
        records1.push({
          payload,
          syncVersionDuringCall: latestAuth.getCurrentSessionVersion(),
        })
      })
      const unsub2 = latestAuth.registerInvalidationListener((payload) => {
        records2.push({
          payload,
          syncVersionDuringCall: latestAuth.getCurrentSessionVersion(),
        })
      })

      // 실제 인증 무효화(로그아웃 시작) 발생
      const signOutDeferred = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred.promise)

      await act(async () => {
        latestAuth.logout()
      })

      expect(records1).toHaveLength(1)
      expect(records2).toHaveLength(1)
      expect(records1[0].syncVersionDuringCall).toBe(initialVersion + 1)
      expect(records2[0].syncVersionDuringCall).toBe(initialVersion + 1)
      expect(records1[0].payload).toEqual({
        sessionVersion: initialVersion + 1,
        showNotice: true,
        reason: 'LOGOUT_START',
      })
      expect(records2[0].payload).toEqual(records1[0].payload)

      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        signOutDeferred.resolve({ error: null })
      })

      unsub1()
      unsub2()
    })

    it('AUTH-CTX-02B: 첫 번째 리스너에서 예외가 발생해도 후속 리스너와 핵심 인증 무효화가 중단되지 않는다', async () => {
      const controller = getController()
      const authSession = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-02b',
      )
      controller.setGetSessionHandler(async () => ({
        data: { session: authSession },
        error: null,
      }))

      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {})
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => {})
      const consoleLogSpy = vi
        .spyOn(console, 'log')
        .mockImplementation(() => {})

      let latestAuth = null
      render(
        <AuthProvider>
          <AuthHarness
            onContext={(ctx) => {
              latestAuth = ctx
            }}
          />
        </AuthProvider>,
      )

      await act(async () => {})
      const initialVersion = latestAuth.getCurrentSessionVersion()

      const throwingListener = vi.fn(() => {
        throw new Error('MOCK_LISTENER_FAILURE_SENTINEL')
      })
      const secondListener = vi.fn()
      const thirdListener = vi.fn()

      const unsub1 = latestAuth.registerInvalidationListener(throwingListener)
      const unsub2 = latestAuth.registerInvalidationListener(secondListener)
      const unsub3 = latestAuth.registerInvalidationListener(thirdListener)

      controller.setSignOutHandler(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        return { error: null }
      })

      await act(async () => {
        await latestAuth.logout()
      })

      expect(throwingListener).toHaveBeenCalledTimes(1)
      expect(secondListener).toHaveBeenCalledTimes(1)
      expect(thirdListener).toHaveBeenCalledTimes(1)
      expect(latestAuth.getCurrentSessionVersion()).toBe(initialVersion + 1)
      expect(screen.getByTestId('auth-authenticated').textContent).toBe('false')
      expect(screen.getByTestId('auth-was-logged-out').textContent).toBe('true')
      expect(consoleErrorSpy).not.toHaveBeenCalled()
      expect(consoleWarnSpy).not.toHaveBeenCalled()
      expect(consoleLogSpy).not.toHaveBeenCalled()

      unsub1()
      unsub2()
      unsub3()
    })

    it('AUTH-CTX-02C: 해제 함수를 호출한 리스너는 이후 무효화 시 호출되지 않으며 다른 리스너는 계속 동작한다', async () => {
      const controller = getController()
      const authSession = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-02c',
      )
      controller.setGetSessionHandler(async () => ({
        data: { session: authSession },
        error: null,
      }))

      let latestAuth = null
      render(
        <AuthProvider>
          <AuthHarness
            onContext={(ctx) => {
              latestAuth = ctx
            }}
          />
        </AuthProvider>,
      )

      await act(async () => {})

      const removedListener = vi.fn()
      const activeListener = vi.fn()

      const unsubscribeRemoved =
        latestAuth.registerInvalidationListener(removedListener)
      const unsubscribeActive =
        latestAuth.registerInvalidationListener(activeListener)

      unsubscribeRemoved()

      await act(async () => {
        controller.emitAuthEvent(
          'SIGNED_IN',
          createMockSession(MOCK_USERS.unauthorized, 'mock-token-02c-switch'),
        )
      })

      expect(removedListener).toHaveBeenCalledTimes(0)
      expect(activeListener).toHaveBeenCalledTimes(1)

      unsubscribeActive()
    })

    it('AUTH-CTX-02D: StrictMode setup-cleanup-setup에서 중복 호출이 없고 언마운트 후 리스너가 잔류하지 않는다', async () => {
      const controller = getController()
      const authSession = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-02d',
      )
      controller.setGetSessionHandler(async () => ({
        data: { session: authSession },
        error: null,
      }))

      const listenerSpy = vi.fn()
      let setupCount = 0
      let cleanupCount = 0

      function StrictListenerChild() {
        const { registerInvalidationListener } = useAuth()

        useEffect(() => {
          setupCount += 1
          const unsubscribe = registerInvalidationListener(listenerSpy)
          return () => {
            cleanupCount += 1
            unsubscribe()
          }
        }, [registerInvalidationListener])

        return <div data-testid="strict-child">mounted</div>
      }

      function StrictHost() {
        const [showChild, setShowChild] = useState(true)
        return (
          <AuthProvider>
            <button
              type="button"
              onClick={() => setShowChild(false)}
            >
              자식 언마운트
            </button>
            {showChild ? <StrictListenerChild /> : null}
          </AuthProvider>
        )
      }

      render(
        <StrictMode>
          <StrictHost />
        </StrictMode>,
      )

      await act(async () => {})

      // StrictMode에서 setup -> cleanup -> setup 수명주기가 실제로 실행되었음을 확인
      expect(setupCount).toBe(2)
      expect(cleanupCount).toBe(1)

      // 1회 인증 전환 발생 → 중복 등록 없이 정확히 1회만 호출되어야 함
      await act(async () => {
        controller.emitAuthEvent(
          'SIGNED_IN',
          createMockSession(MOCK_USERS.unauthorized, 'mock-token-02d-b'),
        )
      })
      expect(listenerSpy).toHaveBeenCalledTimes(1)

      // 자식 컴포넌트 언마운트 후 추가 무효화 발생 → 잔류 리스너 호출 없어야 함
      fireEvent.click(screen.getByRole('button', { name: '자식 언마운트' }))
      expect(screen.queryByTestId('strict-child')).toBeNull()
      expect(cleanupCount).toBe(2)

      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
      })
      expect(listenerSpy).toHaveBeenCalledTimes(1)
    })
  })

  describe('AUTH-CTX-03: 동기 인증 진행 상태 가드, 동일 틱 중복 로그인 및 로그아웃 직후 HEAD 차단', () => {
    it('AUTH-CTX-03A: 초기화·로그인·로그아웃 진행 중 isAuthBusyNow가 동기 true를 반환하고 완료 후 정상 해제된다', async () => {
      const controller = getController()
      const initDeferred = createDeferred()
      controller.setGetSessionHandler(() => initDeferred.promise)

      let latestAuth = null
      render(
        <AuthProvider>
          <AuthHarness
            onContext={(ctx) => {
              latestAuth = ctx
            }}
          />
        </AuthProvider>,
      )

      // 1. 인증 초기화 진행 중
      expect(screen.getByTestId('auth-loading').textContent).toBe('true')
      expect(screen.getByTestId('auth-busy').textContent).toBe('true')
      expect(latestAuth.isAuthBusyNow()).toBe(true)

      await act(async () => {
        initDeferred.resolve({ data: { session: null }, error: null })
      })

      expect(screen.getByTestId('auth-loading').textContent).toBe('false')
      expect(screen.getByTestId('auth-busy').textContent).toBe('false')
      expect(latestAuth.isAuthBusyNow()).toBe(false)

      // 2. 로그인 처리 진행 중 (동기 반환값 즉시 확인 + State 반영 확인)
      const loginDeferred = createDeferred()
      const authSession = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-03a-login',
      )
      controller.setSignInHandler(() => loginDeferred.promise)

      let loginPromise = null
      let busySyncDuringLogin = false
      await act(async () => {
        loginPromise = latestAuth.login(
          MOCK_USERS.authorized.email,
          MOCK_TEST_CREDENTIAL,
        )
        busySyncDuringLogin = latestAuth.isAuthBusyNow()
      })

      expect(busySyncDuringLogin).toBe(true)
      expect(latestAuth.isAuthBusyNow()).toBe(true)
      expect(screen.getByTestId('auth-submitting').textContent).toBe('true')
      expect(screen.getByTestId('auth-busy').textContent).toBe('true')

      await act(async () => {
        loginDeferred.resolve({
          data: { session: authSession, user: authSession.user },
          error: null,
        })
        await loginPromise
      })

      expect(latestAuth.isAuthBusyNow()).toBe(false)
      expect(screen.getByTestId('auth-submitting').textContent).toBe('false')
      expect(screen.getByTestId('auth-busy').textContent).toBe('false')
      expect(screen.getByTestId('auth-authenticated').textContent).toBe('true')

      // 3. 로그아웃 처리 진행 중 (동기 반환값 즉시 확인 + State 반영 확인)
      const logoutDeferred = createDeferred()
      controller.setSignOutHandler(() => logoutDeferred.promise)

      let logoutPromise = null
      let busySyncDuringLogout = false
      await act(async () => {
        logoutPromise = latestAuth.logout()
        busySyncDuringLogout = latestAuth.isAuthBusyNow()
      })

      expect(busySyncDuringLogout).toBe(true)
      expect(latestAuth.isAuthBusyNow()).toBe(true)
      expect(screen.getByTestId('auth-signing-out').textContent).toBe('true')
      expect(screen.getByTestId('auth-busy').textContent).toBe('true')

      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        logoutDeferred.resolve({ error: null })
        await logoutPromise
      })

      expect(latestAuth.isAuthBusyNow()).toBe(false)
      expect(screen.getByTestId('auth-signing-out').textContent).toBe('false')
      expect(screen.getByTestId('auth-busy').textContent).toBe('false')

      // 4. 정상 완료 이후 영구 차단이 아닌 후속 요청 가능 여부 검증
      const secondLoginSession = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-03a-relogin',
      )
      controller.setSignInHandler(async () => ({
        data: { session: secondLoginSession, user: secondLoginSession.user },
        error: null,
      }))

      await act(async () => {
        const res = await latestAuth.login(
          MOCK_USERS.authorized.email,
          MOCK_TEST_CREDENTIAL,
        )
        expect(res.ok).toBe(true)
      })
      expect(controller.mocks.signInWithPassword).toHaveBeenCalledTimes(2)
      expect(latestAuth.isAuthBusyNow()).toBe(false)
    })

    it('AUTH-CTX-03B: 동일 틱 중복 로그인 시도 시 signInWithPassword는 1회만 호출되고 완료 후 진행 상태가 해제된다', async () => {
      const { controller } = await renderAnonymousApp()
      const loginDeferred = createDeferred()
      const authSession = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-03b',
      )
      controller.setSignInHandler(() => loginDeferred.promise)

      const form = fillLoginForm(
        MOCK_USERS.authorized.email,
        MOCK_TEST_CREDENTIAL,
      )

      // 동일 틱에 2회 연속 제출
      await act(async () => {
        fireEvent.submit(form)
        fireEvent.submit(form)
      })

      expect(controller.mocks.signInWithPassword).toHaveBeenCalledTimes(1)
      expect(
        screen.getByRole('button', { name: '로그인 중...' }).disabled,
      ).toBe(true)

      // 정상 로그인 완료 후 진행 상태 해제 확인
      await act(async () => {
        loginDeferred.resolve({
          data: { session: authSession, user: authSession.user },
          error: null,
        })
      })

      expect(screen.getByText('로그인 성공')).toBeTruthy()
      const logoutBtn = screen.getByRole('button', { name: '로그아웃' })
      expect(logoutBtn.disabled).toBe(false)
    })

    it('AUTH-CTX-03C: 로그아웃 시작 직후 신규 HEAD 요청을 차단하고 기존 진행 중 HEAD 응답도 화면에 반영하지 않는다', async () => {
      const { controller } = await renderAuthenticatedApp()
      navigateToMenu('보안 시험 (HEAD)')

      // 1. 기존 진행 중 HEAD 요청 생성 (3개 테이블)
      const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
      fireEvent.click(headBtn)
      const initialHeadBatch = controller.getPendingHeadRequests()
      expect(initialHeadBatch).toHaveLength(3)

      // 2. 로그아웃 보류 시작 직후 동일 틱 및 리렌더 후 HEAD 실행 시도
      const signOutDeferred = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred.promise)

      const logoutBtn = screen.getByRole('button', { name: '로그아웃' })
      await act(async () => {
        logoutBtn.click()
        headBtn.click()
      })

      expect(screen.getByRole('button', { name: '로그아웃 중...' })).toBeTruthy()
      const headBtnDuringLogout = screen.getByRole('button', {
        name: 'API 연결 시험 실행',
      })
      expect(headBtnDuringLogout.disabled).toBe(true)
      fireEvent.click(headBtnDuringLogout)

      // 신규 HEAD 요청이 전혀 추가되지 않았는지 확인 (기존 3건 유지)
      expect(controller.getPendingHeadRequests()).toHaveLength(3)

      // 3. 기존 진행 중이던 HEAD 응답이 로그아웃 보류 중 도착해도 화면에 반영되지 않아야 함
      await act(async () => {
        initialHeadBatch[0].deferred.resolve({ count: 4, error: null, status: 200 })
        initialHeadBatch[1].deferred.resolve({ count: 5, error: null, status: 200 })
        initialHeadBatch[2].deferred.resolve({ count: 3, error: null, status: 200 })
      })

      expect(screen.queryByText('지정 인증 사용자 기준 일치')).toBeNull()
      expect(screen.getByText('실제 API 응답 결과가 아직 없습니다.')).toBeTruthy()

      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        signOutDeferred.resolve({ error: null })
      })
    })
  })

  it('AUTH-CTX-04 (RV-B-01): 인증 불확실 상태 도달 후 로그아웃 진행 해제 시에도 상세 조회와 HEAD 요청이 모두 제한되고 로그아웃 재시도는 허용되어야 한다', async () => {
    const { controller } = await renderAuthenticatedApp()
    navigateToMenu('고객 상세 조회')

    // 로그아웃 실패 + getSession 재확인 실패 → 인증 불확실 상태 유도
    controller.setSignOutHandler(async () => ({
      error: { message: 'Failed to fetch', code: 'NETWORK' },
    }))
    controller.setGetSessionHandler(async () => {
      throw new Error('Mock storage read failure')
    })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })

    // 전제 1: 실제 인증 불확실 상태 도달 및 상세 조회 제한 확인
    expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
    expect(
      screen.getByText(
        '로컬 인증 상태를 확인할 수 없어 상세 데이터 조회를 일시 제한했습니다.',
      ),
    ).toBeTruthy()
    expect(screen.queryByRole('tab', { name: /고객 상세 조회/ })).toBeNull()
    expect(document.getElementById('customers-page-title')).toBeNull()
    expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()

    // 전제 2: 로그아웃 진행 상태 해제 및 안전한 로그아웃 재시도 버튼 활성화 확인
    const logoutBtn = screen.getByRole('button', { name: '로그아웃' })
    expect(logoutBtn.disabled).toBe(false)

    // 핵심 검증 (RV-B-01): 인증 불확실 상태에서는 HEAD API 요청도 제한되어야 함
    navigateToMenu('보안 시험 (HEAD)')
    const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
    const headButtonDisabled = headBtn.disabled
    fireEvent.click(headBtn)
    const headRequestsTriggered = controller.getPendingHeadRequests().length

    expect({ headRequestsTriggered, headButtonDisabled }).toEqual({
      headRequestsTriggered: 0,
      headButtonDisabled: true,
    })
  })

  describe('AUTH-CTX-05 (RV-B-02): 인증 오류 민감정보 미노출 및 알려진 오류 메시지 유지', () => {
    it('AUTH-CTX-05A: 알려지지 않은 오류 message에 삽입된 가상 민감 문자열이 화면 및 콘솔에 노출되지 않아야 한다', async () => {
      const { controller } = await renderAnonymousApp()
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {})
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => {})
      const consoleLogSpy = vi
        .spyOn(console, 'log')
        .mockImplementation(() => {})

      controller.setSignInHandler(async () => ({
        data: { session: null, user: null },
        error: {
          message: `Upstream failure detail: ${MOCK_SECRET_SENTINEL_MESSAGE}`,
        },
      }))

      const form = fillLoginForm(
        MOCK_USERS.authorized.email,
        MOCK_TEST_CREDENTIAL,
      )
      await act(async () => {
        fireEvent.submit(form)
      })

      expect(screen.getByText('로그인 실패')).toBeTruthy()

      const renderedText = document.body.textContent ?? ''
      const consoleOutputs = [
        ...consoleErrorSpy.mock.calls,
        ...consoleWarnSpy.mock.calls,
        ...consoleLogSpy.mock.calls,
      ]
        .flat()
        .map((item) => String(item))
        .join(' ')

      expect(consoleOutputs).not.toContain(MOCK_SECRET_SENTINEL_MESSAGE)
      expect(renderedText).not.toContain(MOCK_SECRET_SENTINEL_MESSAGE)
    })

    it('AUTH-CTX-05B: 알려지지 않은 오류 code에 삽입된 가상 민감 문자열이 화면 및 콘솔에 노출되지 않아야 한다', async () => {
      const { controller } = await renderAnonymousApp()
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {})
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => {})
      const consoleLogSpy = vi
        .spyOn(console, 'log')
        .mockImplementation(() => {})

      controller.setSignInHandler(async () => ({
        data: { session: null, user: null },
        error: {
          message: 'Unknown backend auth exception',
          code: MOCK_SECRET_SENTINEL_CODE,
        },
      }))

      const form = fillLoginForm(
        MOCK_USERS.authorized.email,
        MOCK_TEST_CREDENTIAL,
      )
      await act(async () => {
        fireEvent.submit(form)
      })

      expect(screen.getByText('로그인 실패')).toBeTruthy()

      const renderedText = document.body.textContent ?? ''
      const consoleOutputs = [
        ...consoleErrorSpy.mock.calls,
        ...consoleWarnSpy.mock.calls,
        ...consoleLogSpy.mock.calls,
      ]
        .flat()
        .map((item) => String(item))
        .join(' ')

      expect(consoleOutputs).not.toContain(MOCK_SECRET_SENTINEL_CODE)
      expect(renderedText).not.toContain(MOCK_SECRET_SENTINEL_CODE)
    })

    it('AUTH-CTX-05C: 알려진 정상 인증 오류(자격증명 불일치·미인증 이메일·요청 과다·네트워크 오류)는 기존 한국어 안내 메시지를 유지한다', async () => {
      const { controller } = await renderAnonymousApp()

      const cases = [
        {
          error: { message: 'Invalid login credentials' },
          expected: '이메일 또는 비밀번호가 올바르지 않습니다.',
        },
        {
          error: { message: 'Email not confirmed' },
          expected: '이메일 인증이 완료되지 않은 계정입니다.',
        },
        {
          error: { message: 'Too many requests', status: 429 },
          expected: '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        },
        {
          error: { message: 'Failed to fetch' },
          expected: '네트워크 연결 오류로 인증 서버에 접속하지 못했습니다.',
        },
      ]

      for (const testCase of cases) {
        controller.setSignInHandler(async () => ({
          data: { session: null, user: null },
          error: testCase.error,
        }))

        const form = fillLoginForm(
          MOCK_USERS.authorized.email,
          MOCK_TEST_CREDENTIAL,
        )
        await act(async () => {
          fireEvent.submit(form)
        })

        expect(screen.getByText(testCase.expected)).toBeTruthy()
      }
    })
  })

  describe('AUTH-CTX-06 (RV-B-03): 지연 로그인 응답과 인증 이벤트 경합', () => {
    it('AUTH-CTX-06A [시나리오 A - 정상 SDK 흐름]: 로그인 중 동일 사용자 SIGNED_IN 이벤트 후 signInWithPassword 성공 응답이 일관 상태를 유지한다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-06a-same',
      )
      const loginDeferredA = createDeferred()

      controller.setSignInHandler(() => loginDeferredA.promise)

      const form = fillLoginForm(
        MOCK_USERS.authorized.email,
        MOCK_TEST_CREDENTIAL,
      )
      await act(async () => {
        fireEvent.submit(form)
      })
      expect(controller.mocks.signInWithPassword).toHaveBeenCalledTimes(1)

      // 정상 Supabase SDK 동작: signInWithPassword 완료 직전 동일 사용자 SIGNED_IN 이벤트 발행
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionA)
      })

      // 이어서 동일 세션으로 signInWithPassword 응답 완료
      await act(async () => {
        loginDeferredA.resolve({
          data: { session: sessionA, user: sessionA.user },
          error: null,
        })
      })

      expect(
        screen.getAllByText(MOCK_USERS.authorized.email).length,
      ).toBeGreaterThan(0)
      expect(screen.getByText('인증됨 (로그인 상태)')).toBeTruthy()
      expect(screen.getByText('로그인 성공')).toBeTruthy()
      expect(screen.getByRole('button', { name: '로그아웃' }).disabled).toBe(
        false,
      )
    })

    it('AUTH-CTX-06B [시나리오 B - 타 사용자 경합]: 로그인 A 보류 중 사용자 B 인증 확정 후 오래된 로그인 A 응답이 사용자 B 세션을 덮어쓰지 않아야 한다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-06b-user-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-06b-user-b',
      )
      const loginDeferredA = createDeferred()

      controller.setSignInHandler(() => loginDeferredA.promise)

      // 1. 사용자 A 로그인 요청 시작 (보류)
      const form = fillLoginForm(
        MOCK_USERS.authorized.email,
        MOCK_TEST_CREDENTIAL,
      )
      await act(async () => {
        fireEvent.submit(form)
      })
      expect(controller.mocks.signInWithPassword).toHaveBeenCalledTimes(1)

      // 2. 로그인 A 응답 도착 전, 사용자 B의 최신 인증 이벤트 확정
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })
      expect(
        screen.getAllByText(MOCK_USERS.unauthorized.email).length,
      ).toBeGreaterThan(0)

      // 3. 오래된 로그인 A 응답 뒤늦게 완료 → 사용자 B 세션을 덮어쓰면 안 됨
      await act(async () => {
        loginDeferredA.resolve({
          data: { session: sessionA, user: sessionA.user },
          error: null,
        })
      })

      expect(
        screen.queryAllByText(MOCK_USERS.unauthorized.email).length,
      ).toBeGreaterThan(0)
      expect(screen.queryAllByText(MOCK_USERS.authorized.email)).toHaveLength(0)
      expect(screen.queryByText('로그인 성공')).toBeNull()
    })

    it('AUTH-CTX-06C [시나리오 C - 로그아웃 경합]: 로그인 A 보류 중 SIGNED_OUT 발생 후 오래된 로그인 A 응답이 로그아웃된 세션을 복원하지 않아야 한다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-06c-user-a',
      )
      const loginDeferredA = createDeferred()

      controller.setSignInHandler(() => loginDeferredA.promise)

      // 1. 사용자 A 로그인 요청 시작 (보류)
      const form = fillLoginForm(
        MOCK_USERS.authorized.email,
        MOCK_TEST_CREDENTIAL,
      )
      await act(async () => {
        fireEvent.submit(form)
      })
      expect(controller.mocks.signInWithPassword).toHaveBeenCalledTimes(1)

      // 2. 로그인 A 응답 도착 전, SIGNED_OUT 이벤트 발생
      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
      })

      // 3. 오래된 로그인 A 응답 뒤늦게 완료 → 로그아웃 상태를 깨고 세션을 복원하면 안 됨
      await act(async () => {
        loginDeferredA.resolve({
          data: { session: sessionA, user: sessionA.user },
          error: null,
        })
      })

      expect(screen.queryAllByText(MOCK_USERS.authorized.email)).toHaveLength(0)
      expect(screen.queryByText('인증됨 (로그인 상태)')).toBeNull()
      navigateToMenu('고객 상세 조회')
      expect(
        screen.getByText('상세 데이터 조회 화면은 로그인 후 이용할 수 있습니다.'),
      ).toBeTruthy()
    })

    it('AUTH-CTX-06D [시나리오 D - 오래된 오류 및 finally 간섭]: 로그인 A 보류 중 사용자 B 인증 확정 후 A의 지연 오류·finally가 B의 인증 상태와 피드백을 훼손하지 않아야 한다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-06d-user-b',
      )
      const loginDeferredA = createDeferred()

      controller.setSignInHandler(() => loginDeferredA.promise)

      // 1. 사용자 A 로그인 요청 시작 (보류)
      const form = fillLoginForm(
        MOCK_USERS.authorized.email,
        MOCK_TEST_CREDENTIAL,
      )
      await act(async () => {
        fireEvent.submit(form)
      })
      expect(controller.mocks.signInWithPassword).toHaveBeenCalledTimes(1)

      // 2. 대기 중 사용자 B 인증 이벤트 확정 → 새 인증 세션 확정 시 이전 제출 상태가 B의 로그아웃을 막지 않아야 함
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })
      expect(
        screen.getAllByText(MOCK_USERS.unauthorized.email).length,
      ).toBeGreaterThan(0)

      const logoutButtonBeforeStaleError = screen.getByRole('button', {
        name: '로그아웃',
      })
      const wasLogoutBlockedByStaleLogin = logoutButtonBeforeStaleError.disabled

      // 3. 오래된 로그인 A가 인증 오류로 종료되고 finally 실행
      await act(async () => {
        loginDeferredA.resolve({
          data: { session: null, user: null },
          error: { message: 'Invalid login credentials' },
        })
      })

      // 사용자 B 세션은 유지되어야 하며, 오래된 로그인 A의 오류 배너 및 제출 상태 간섭이 없어야 함
      expect(
        screen.queryAllByText(MOCK_USERS.unauthorized.email).length,
      ).toBeGreaterThan(0)
      expect(screen.getByText('인증됨 (로그인 상태)')).toBeTruthy()
      expect({
        wasLogoutBlockedByStaleLogin,
        staleErrorTitleShown: screen.queryByText('로그인 실패') !== null,
        staleErrorMessageShown:
          screen.queryByText('이메일 또는 비밀번호가 올바르지 않습니다.') !==
          null,
      }).toEqual({
        wasLogoutBlockedByStaleLogin: false,
        staleErrorTitleShown: false,
        staleErrorMessageShown: false,
      })
    })
  })
})
