import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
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

const MOCK_DUMMY_CREDENTIAL = 'mock-dummy-password-only'
const MOCK_DUMMY_CREDENTIAL_NEW = 'mock-dummy-password-updated'
const MOCK_NESTED_CAUSE_SENTINEL = 'MOCK_NESTED_CAUSE_SECRET_SENTINEL'
const MOCK_NESTED_DETAIL_SENTINEL = 'MOCK_NESTED_DETAIL_SECRET_SENTINEL'
const MOCK_REJECT_CAUSE_SENTINEL = 'MOCK_REJECT_CAUSE_SECRET_SENTINEL'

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
 * 객체·중첩 속성·Error.cause까지 재귀 탐색해 모든 문자열 조각을 수집한다.
 * String(object) 단독 변환으로 중첩 필드가 누락되는 문제를 방지한다.
 *
 * @param {unknown} value 검사 대상 값
 * @param {Set<unknown>} [visited] 순환 참조 방지 집합
 * @returns {string[]} 수집된 문자열 목록
 */
function collectInspectableStrings(value, visited = new Set()) {
  if (value === null || value === undefined) {
    return []
  }
  if (typeof value === 'string') {
    return [value]
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return [String(value)]
  }
  if (typeof value !== 'object') {
    return []
  }
  if (visited.has(value)) {
    return []
  }
  visited.add(value)

  const collected = []
  if (value instanceof Error) {
    if (typeof value.name === 'string') collected.push(value.name)
    if (typeof value.message === 'string') collected.push(value.message)
    if (typeof value.stack === 'string') collected.push(value.stack)
    if ('cause' in value) {
      collected.push(...collectInspectableStrings(value.cause, visited))
    }
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collected.push(...collectInspectableStrings(item, visited))
    }
    return collected
  }
  for (const key of Object.keys(value)) {
    collected.push(key)
    collected.push(...collectInspectableStrings(value[key], visited))
  }
  return collected
}

/**
 * 단일 AuthProvider 인스턴스 내부의 인증 상태를 안전하게 관찰하기 위한 하네스 컴포넌트.
 *
 * @param {{ onContext: (ctx: object) => void }} props
 */
function AuthInspector({ onContext }) {
  const auth = useAuth()

  useEffect(() => {
    onContext(auth)
  }, [auth, onContext])

  return (
    <div data-testid="auth-inspector">
      <span data-testid="ins-loading">{String(auth.isAuthLoading)}</span>
      <span data-testid="ins-submitting">{String(auth.isAuthSubmitting)}</span>
      <span data-testid="ins-signing-out">{String(auth.isSigningOut)}</span>
      <span data-testid="ins-busy">{String(auth.isAuthBusy)}</span>
      <span data-testid="ins-uncertain">{String(auth.isSessionUncertain)}</span>
      <span data-testid="ins-authenticated">
        {String(auth.isAuthenticated)}
      </span>
      <span data-testid="ins-email">{auth.currentUserEmail ?? 'none'}</span>
      <span data-testid="ins-token">{auth.session?.access_token ?? 'none'}</span>
      <span data-testid="ins-version">{String(auth.sessionVersion)}</span>
      <span data-testid="ins-feedback-title">
        {auth.authFeedback?.title ?? 'none'}
      </span>
    </div>
  )
}

/**
 * 지정 인증 사용자로 로그인된 초기 상태의 App을 렌더링한다.
 */
async function renderAuthenticatedApp(
  user = MOCK_USERS.authorized,
  tokenLabel = 'mock-token-bf-auth',
) {
  const controller = getController()
  const authSession = createMockSession(user, tokenLabel)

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
 * 로그인 폼에 가상 이메일·가상 비밀번호를 입력하고 form 요소를 반환한다.
 */
function fillLoginForm(emailInput, passwordInput) {
  const emailField = screen.getByLabelText('이메일')
  const passwordField = screen.getByLabelText('비밀번호')
  fireEvent.change(emailField, { target: { value: emailInput } })
  fireEvent.change(passwordField, { target: { value: passwordInput } })
  return emailField.closest('form')
}

/**
 * 상세 조회 탭 패널 요소를 반환한다.
 *
 * @param {'customers' | 'products' | 'orders'} tabKey
 */
function getDetailPanel(tabKey) {
  const titleEl = document.getElementById(`${tabKey}-page-title`)
  const section = titleEl?.closest('section')
  const panel = section?.querySelector('.detail-panels-wrapper')
  if (!panel) {
    throw new Error(`상세 조회 패널을 찾을 수 없습니다: ${tabKey}`)
  }
  return panel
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

describe('Phase B++ 인증 보호 결함 수정 보완 시험 (BF-01~BF-12)', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('BF-01: 기존 HEAD 요청이 0건인 상태에서 로그아웃 시작 직후 동일 틱 HEAD 요청을 동기적으로 차단한다', async () => {
    const { controller } = await renderAuthenticatedApp()
    navigateToMenu('보안 시험 (HEAD)')
    expect(controller.getPendingHeadRequests()).toHaveLength(0)

    const signOutDeferred = createDeferred()
    controller.setSignOutHandler(() => signOutDeferred.promise)

    const logoutBtn = screen.getByRole('button', { name: '로그아웃' })
    const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })

    // 동일 틱 내 로그아웃 클릭 직후 HEAD 클릭
    await act(async () => {
      logoutBtn.click()
      headBtn.click()
    })

    expect(controller.mocks.signOut).toHaveBeenCalledTimes(1)
    expect(controller.getPendingHeadRequests()).toHaveLength(0)
    expect(
      screen.getByRole('button', { name: 'API 연결 시험 실행' }).disabled,
    ).toBe(true)

    await act(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      signOutDeferred.resolve({ error: null })
    })
  })

  it('BF-02: 인증 불확실 상태 진입 시 isSessionUncertainNow(true)와 isAuthBusyNow(false)가 분리 유지되고 안전 로그아웃 후 복구된다', async () => {
    const controller = getController()
    const authSession = createMockSession(
      MOCK_USERS.authorized,
      'mock-token-bf02',
    )
    controller.setGetSessionHandler(async () => ({
      data: { session: authSession },
      error: null,
    }))

    let latestAuth = null
    render(
      <AuthProvider>
        <AuthInspector
          onContext={(ctx) => {
            latestAuth = ctx
          }}
        />
      </AuthProvider>,
    )

    await act(async () => {})
    expect(typeof latestAuth.isSessionUncertainNow).toBe('function')
    expect(latestAuth.isSessionUncertainNow()).toBe(false)
    expect(latestAuth.isAuthBusyNow()).toBe(false)

    // 로그아웃 실패 + getSession 재확인 예외 → 인증 불확실 상태 진입
    controller.setSignOutHandler(async () => ({
      error: { message: 'Failed to fetch', code: 'NETWORK' },
    }))
    controller.setGetSessionHandler(async () => {
      throw new Error('Mock storage read error')
    })

    await act(async () => {
      await latestAuth.logout()
    })

    expect(latestAuth.isSessionUncertainNow()).toBe(true)
    expect(screen.getByTestId('ins-uncertain').textContent).toBe('true')
    // 핵심: 불확실 상태가 isAuthBusyNow에 합산되어 로그아웃 재시도를 차단하면 안 됨
    expect(latestAuth.isAuthBusyNow()).toBe(false)
    expect(screen.getByTestId('ins-busy').textContent).toBe('false')

    // 안전한 로그아웃 재시도 허용 및 복구 검증
    controller.setSignOutHandler(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })

    await act(async () => {
      const retryRes = await latestAuth.logout()
      expect(retryRes.ok).toBe(true)
    })

    expect(controller.mocks.signOut).toHaveBeenCalledTimes(2)
    expect(latestAuth.isSessionUncertainNow()).toBe(false)
    expect(screen.getByTestId('ins-uncertain').textContent).toBe('false')
  })

  it('BF-03: 오류 객체 내부 중첩 속성(cause·details)과 Promise reject 예외의 가상 민감정보가 화면과 Console에 노출되지 않는다', async () => {
    const { controller } = await renderAnonymousApp()
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    const consoleWarnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => {})
    const consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

    // 1. 중첩 cause·details 포함 오류 객체 반환 경로
    controller.setSignInHandler(async () => ({
      data: { session: null, user: null },
      error: {
        message: `Unclassified auth error ${MOCK_NESTED_DETAIL_SENTINEL}`,
        code: MOCK_NESTED_CAUSE_SENTINEL,
        details: { raw: MOCK_NESTED_DETAIL_SENTINEL },
        cause: { nestedSecret: MOCK_NESTED_CAUSE_SENTINEL },
      },
    }))

    const form1 = fillLoginForm(
      MOCK_USERS.authorized.email,
      MOCK_DUMMY_CREDENTIAL,
    )
    await act(async () => {
      fireEvent.submit(form1)
    })

    expect(screen.getByText('로그인 실패')).toBeTruthy()

    // 2. 중첩 cause를 가진 Error 객체 Promise reject(catch) 경로
    controller.setSignInHandler(async () => {
      const nestedErr = new Error(
        `Unexpected auth transport failure ${MOCK_REJECT_CAUSE_SENTINEL}`,
      )
      nestedErr.cause = {
        innerToken: MOCK_REJECT_CAUSE_SENTINEL,
        detail: MOCK_NESTED_DETAIL_SENTINEL,
      }
      throw nestedErr
    })

    const form2 = fillLoginForm(
      MOCK_USERS.authorized.email,
      MOCK_DUMMY_CREDENTIAL,
    )
    await act(async () => {
      fireEvent.submit(form2)
    })

    expect(screen.getByText('로그인 오류')).toBeTruthy()

    const renderedText = document.body.textContent ?? ''
    const allConsoleStrings = [
      ...consoleErrorSpy.mock.calls,
      ...consoleWarnSpy.mock.calls,
      ...consoleLogSpy.mock.calls,
    ]
      .flatMap((args) => args.flatMap((arg) => collectInspectableStrings(arg)))
      .join(' ')

    for (const sentinel of [
      MOCK_NESTED_CAUSE_SENTINEL,
      MOCK_NESTED_DETAIL_SENTINEL,
      MOCK_REJECT_CAUSE_SENTINEL,
    ]) {
      expect(renderedText).not.toContain(sentinel)
      expect(allConsoleStrings).not.toContain(sentinel)
    }
    expect(controller.mocks.signInWithPassword).toHaveBeenCalledTimes(2)
  })

  describe('BF-04 (FC-BF-06): 이전 로그인 finally의 신규 로그인 진행 상태 및 신규 입력값 보호', () => {
    it('BF-04A: 이전 로그인 A의 finally가 신규 로그인 B의 isAuthSubmitting 및 isAuthBusyNow를 해제하지 않는다', async () => {
      const controller = getController()
      controller.setGetSessionHandler(async () => ({
        data: { session: null },
        error: null,
      }))

      let latestAuth = null
      render(
        <AuthProvider>
          <AuthInspector
            onContext={(ctx) => {
              latestAuth = ctx
            }}
          />
        </AuthProvider>,
      )

      await act(async () => {})

      const loginDeferredA = createDeferred()
      const loginDeferredB = createDeferred()
      let loginCallCount = 0
      controller.setSignInHandler(() => {
        loginCallCount += 1
        return loginCallCount === 1
          ? loginDeferredA.promise
          : loginDeferredB.promise
      })

      // 1. 로그인 A 시작 (보류)
      let promiseA = null
      await act(async () => {
        promiseA = latestAuth.login(
          MOCK_USERS.authorized.email,
          MOCK_DUMMY_CREDENTIAL,
        )
      })
      expect(latestAuth.isAuthBusyNow()).toBe(true)

      // 2. SIGNED_OUT으로 로그인 A 대체 → 즉시 신규 로그인 B 시작
      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
      })
      expect(latestAuth.isAuthBusyNow()).toBe(false)

      let promiseB = null
      await act(async () => {
        promiseB = latestAuth.login(
          MOCK_USERS.unauthorized.email,
          MOCK_DUMMY_CREDENTIAL_NEW,
        )
      })
      expect(controller.mocks.signInWithPassword).toHaveBeenCalledTimes(2)
      expect(latestAuth.isAuthBusyNow()).toBe(true)
      expect(screen.getByTestId('ins-submitting').textContent).toBe('true')

      // 3. 오래된 로그인 A가 오류로 종료되며 finally 실행 → B의 제출 상태를 건드리면 안 됨
      await act(async () => {
        loginDeferredA.resolve({
          data: { session: null, user: null },
          error: { message: 'Invalid login credentials' },
        })
        await promiseA
      })

      expect(latestAuth.isAuthBusyNow()).toBe(true)
      expect(screen.getByTestId('ins-submitting').textContent).toBe('true')
      expect(screen.getByTestId('ins-feedback-title').textContent).toBe('none')

      // 4. 신규 로그인 B 정상 완료 후 상태 확정 및 해제
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-bf04-b',
      )
      await act(async () => {
        loginDeferredB.resolve({
          data: { session: sessionB, user: sessionB.user },
          error: null,
        })
        await promiseB
      })

      expect(latestAuth.isAuthBusyNow()).toBe(false)
      expect(screen.getByTestId('ins-submitting').textContent).toBe('false')
      expect(screen.getByTestId('ins-email').textContent).toBe(
        MOCK_USERS.unauthorized.email,
      )
    })

    it('BF-04B: 이전 로그인 완료가 새로 입력한 비밀번호와 비밀번호 표시 상태를 초기화하지 않으며 정상 로그인 완료 시에는 초기화된다', async () => {
      const { controller } = await renderAnonymousApp()
      const loginDeferredA = createDeferred()
      const loginDeferredB = createDeferred()
      let calls = 0
      controller.setSignInHandler(() => {
        calls += 1
        return calls === 1 ? loginDeferredA.promise : loginDeferredB.promise
      })

      // 1. 로그인 A 제출 (보류)
      const form = fillLoginForm(
        MOCK_USERS.authorized.email,
        MOCK_DUMMY_CREDENTIAL,
      )
      await act(async () => {
        fireEvent.submit(form)
      })

      // 2. SIGNED_OUT으로 로그인 A 대체 → 폼 재활성화 후 사용자가 새 비밀번호 입력 및 표시 토글
      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
      })

      const passwordInput = screen.getByLabelText('비밀번호')
      const toggleBtn = screen.getByRole('button', { name: '비밀번호 표시' })
      fireEvent.change(passwordInput, {
        target: { value: MOCK_DUMMY_CREDENTIAL_NEW },
      })
      fireEvent.click(toggleBtn)
      expect(passwordInput.value).toBe(MOCK_DUMMY_CREDENTIAL_NEW)
      expect(passwordInput.type).toBe('text')

      // 3. 오래된 로그인 A가 뒤늦게 완료 → 새 비밀번호 입력값과 표시 상태를 절대 초기화하면 안 됨
      await act(async () => {
        loginDeferredA.resolve({
          data: { session: null, user: null },
          error: { message: 'Invalid login credentials' },
        })
      })

      expect(screen.getByLabelText('비밀번호').value).toBe(
        MOCK_DUMMY_CREDENTIAL_NEW,
      )
      expect(screen.getByLabelText('비밀번호').type).toBe('text')

      // 4. 정상 신규 로그인 B 제출 및 정상 실패 완료 시에는 해당 제출의 비밀번호·표시 상태 초기화 유지
      await act(async () => {
        fireEvent.submit(screen.getByLabelText('이메일').closest('form'))
      })
      await act(async () => {
        loginDeferredB.resolve({
          data: { session: null, user: null },
          error: { message: 'Invalid login credentials' },
        })
      })

      expect(screen.getByLabelText('비밀번호').value).toBe('')
      expect(screen.getByLabelText('비밀번호').type).toBe('password')
    })
  })

  describe('BF-05 (FC-BF-04): 로그아웃 진행 중·완료 후 오래된 로그인 오류 및 성공 응답 보호', () => {
    it('BF-05A: 로그아웃 진행 중 오래된 로그인 A 오류·finally 도착 시 진행 중 로그아웃 상태를 훼손하지 않는다', async () => {
      const controller = getController()
      controller.setGetSessionHandler(async () => ({
        data: { session: null },
        error: null,
      }))

      let latestAuth = null
      render(
        <AuthProvider>
          <AuthInspector
            onContext={(ctx) => {
              latestAuth = ctx
            }}
          />
        </AuthProvider>,
      )
      await act(async () => {})

      const loginDeferredA = createDeferred()
      controller.setSignInHandler(() => loginDeferredA.promise)

      let promiseA = null
      await act(async () => {
        promiseA = latestAuth.login(
          MOCK_USERS.authorized.email,
          MOCK_DUMMY_CREDENTIAL,
        )
      })

      // 사용자 B 인증 확정 후 B가 로그아웃 시작(보류)
      await act(async () => {
        controller.emitAuthEvent(
          'SIGNED_IN',
          createMockSession(MOCK_USERS.unauthorized, 'mock-token-bf05a-b'),
        )
      })

      const signOutDeferred = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred.promise)

      let logoutPromise = null
      await act(async () => {
        logoutPromise = latestAuth.logout()
      })
      expect(screen.getByTestId('ins-signing-out').textContent).toBe('true')
      expect(latestAuth.isAuthBusyNow()).toBe(true)

      // 구 로그인 A 오류 및 finally 도착 → 진행 중 로그아웃에 간섭 없음
      await act(async () => {
        loginDeferredA.resolve({
          data: { session: null, user: null },
          error: { message: 'Invalid login credentials' },
        })
        await promiseA
      })

      expect(screen.getByTestId('ins-signing-out').textContent).toBe('true')
      expect(latestAuth.isAuthBusyNow()).toBe(true)
      expect(screen.getByTestId('ins-feedback-title').textContent).toBe('none')

      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        signOutDeferred.resolve({ error: null })
        await logoutPromise
      })
      expect(screen.getByTestId('ins-authenticated').textContent).toBe('false')
    })

    it('BF-05B: 로그아웃 진행 중 오래된 로그인 A 성공 응답으로 SDK 세션이 잔류하면 로그아웃 우선 유지 후 비인증 HEAD를 차단하고 안전 재로그아웃으로 복구한다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-bf05b-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-bf05b-b',
      )
      const loginDeferredA = createDeferred()
      controller.setSignInHandler(() => loginDeferredA.promise)

      // 1. 로그인 A 시작 (보류) → 사용자 B 인증 확정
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

      // 2. 사용자 B 로그아웃 시작 (보류)
      const signOutDeferred = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred.promise)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })
      expect(screen.getByRole('button', { name: '로그아웃 중...' })).toBeTruthy()

      // 3. 로그아웃 대기 중 오래된 로그인 A가 성공 응답(SDK에 A 잔류 시뮬레이션)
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

      // 로그아웃 진행 상태는 유지되어야 하며 A로 덮어쓰지 않아야 함
      expect(screen.getByRole('button', { name: '로그아웃 중...' })).toBeTruthy()
      expect(screen.queryAllByText(MOCK_USERS.authorized.email)).toHaveLength(0)

      // 4. 로그아웃 완료되더라도 SDK에 잔류한 세션 A가 감지되면 HEAD 시험이 차단되어야 함
      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        signOutDeferred.resolve({ error: null })
      })

      navigateToMenu('보안 시험 (HEAD)')
      const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
      expect(headBtn.disabled).toBe(true)
      fireEvent.click(headBtn)
      expect(controller.getPendingHeadRequests()).toHaveLength(0)

      // 5. 안전 세션 초기화(로그아웃 재시도)로 SDK 세션 정리 후 정상 비인증 HEAD 허용
      controller.setGetSessionHandler(async () => ({
        data: { session: null },
        error: null,
      }))
      controller.setSignOutHandler(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        return { error: null }
      })

      const resetBtn = screen.getByRole('button', {
        name: '세션 초기화 (로그아웃 재시도)',
      })
      await act(async () => {
        fireEvent.click(resetBtn)
      })

      expect(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }).disabled,
      ).toBe(false)
    })

    it('BF-05C: 로그아웃 완료 이후 오래된 로그인 A의 지연 SIGNED_IN 및 성공 응답이 도착해도 콜백 내 SDK 호출 없이 조회를 차단한다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-bf05c-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-bf05c-b',
      )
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
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })

      // 사용자 B 로그아웃 완료
      controller.setSignOutHandler(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        return { error: null }
      })
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })
      expect(screen.getByText('로그아웃 완료')).toBeTruthy()

      const getSessionCallsBeforeEvent = controller.mocks.getSession.mock.calls.length
      const signOutCallsBeforeEvent = controller.mocks.signOut.mock.calls.length

      // 로그아웃 완료 이후 SDK가 A를 저장하고 지연 SIGNED_IN(A) 발행
      controller.setGetSessionHandler(async () => ({
        data: { session: sessionA },
        error: null,
      }))
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionA)
      })

      // 인증 이벤트 콜백 내부에서 getSession/signOut 호출 금지 검증
      expect(controller.mocks.getSession.mock.calls.length).toBe(
        getSessionCallsBeforeEvent,
      )
      expect(controller.mocks.signOut.mock.calls.length).toBe(
        signOutCallsBeforeEvent,
      )

      // 이어서 오래된 로그인 A Promise 완료
      await act(async () => {
        loginDeferredA.resolve({
          data: { session: sessionA, user: sessionA.user },
          error: null,
        })
      })

      // 불확실 제한으로 HEAD 및 상세 조회 모두 차단되어야 함
      navigateToMenu('보안 시험 (HEAD)')
      const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
      expect(headBtn.disabled).toBe(true)
      fireEvent.click(headBtn)
      expect(controller.getPendingHeadRequests()).toHaveLength(0)
      navigateToMenu('고객 상세 조회')
      expect(screen.queryByRole('tab', { name: /고객 상세 조회/ })).toBeNull()
      expect(document.getElementById('customers-page-title')).toBeNull()
      expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()
      expect(
        screen.getByRole('button', { name: '세션 초기화 (로그아웃 재시도)' }),
      ).toBeTruthy()
    })
  })

  it('BF-06: 오래된 로그인 A가 Promise reject(catch)로 종료되어도 최신 사용자 B 세션·피드백을 훼손하지 않고 콘솔 오류를 남기지 않는다', async () => {
    const { controller } = await renderAnonymousApp()
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})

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
      controller.emitAuthEvent(
        'SIGNED_IN',
        createMockSession(MOCK_USERS.unauthorized, 'mock-token-bf06-b'),
      )
    })

    await act(async () => {
      loginDeferredA.reject(new TypeError('Failed to fetch'))
    })

    expect(
      screen.queryAllByText(MOCK_USERS.unauthorized.email).length,
    ).toBeGreaterThan(0)
    expect(screen.getByText('인증됨 (로그인 상태)')).toBeTruthy()
    expect(screen.queryByText('로그인 오류')).toBeNull()
    expect(consoleErrorSpy).not.toHaveBeenCalled()
  })

  describe('BF-07 (CR-BF-01 / FC-BF-01): 정상 로그인 v1 응답과 TOKEN_REFRESHED v2 경합 및 완료 후 데이터 조회', () => {
    it('BF-07A: 로그인 A 보류 중 SIGNED_IN(v1) 및 TOKEN_REFRESHED(v2) 이후 구 v1 응답 도착 시 최신 v2 토큰과 Session Version을 유지한다', async () => {
      const controller = getController()
      controller.setGetSessionHandler(async () => ({
        data: { session: null },
        error: null,
      }))

      let latestAuth = null
      render(
        <AuthProvider>
          <AuthInspector
            onContext={(ctx) => {
              latestAuth = ctx
            }}
          />
        </AuthProvider>,
      )
      await act(async () => {})

      const loginDeferredA = createDeferred()
      controller.setSignInHandler(() => loginDeferredA.promise)

      const sessionV1 = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-bf07-v1',
      )
      const sessionV2 = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-bf07-v2',
      )

      let loginPromise = null
      await act(async () => {
        loginPromise = latestAuth.login(
          MOCK_USERS.authorized.email,
          MOCK_DUMMY_CREDENTIAL,
        )
      })

      // 1. 동일 사용자 SIGNED_IN(v1) 발생 → sessionVersion 1회 증가
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionV1)
      })
      const versionAfterSignedIn = latestAuth.getCurrentSessionVersion()
      expect(screen.getByTestId('ins-token').textContent).toBe(
        'mock-token-bf07-v1',
      )

      // 2. 동일 사용자 TOKEN_REFRESHED(v2) 발생 → 최신 토큰 v2 반영, sessionVersion 불변
      await act(async () => {
        controller.emitAuthEvent('TOKEN_REFRESHED', sessionV2)
      })
      expect(latestAuth.getCurrentSessionVersion()).toBe(versionAfterSignedIn)
      expect(screen.getByTestId('ins-token').textContent).toBe(
        'mock-token-bf07-v2',
      )

      // 3. 최초 signInWithPassword 응답이 v1으로 뒤늦게 도착 → 최신 v2 유지 및 sessionVersion 불변
      let loginResult = null
      await act(async () => {
        loginDeferredA.resolve({
          data: { session: sessionV1, user: sessionV1.user },
          error: null,
        })
        loginResult = await loginPromise
      })

      expect(loginResult.ok).toBe(true)
      expect(loginResult.superseded).toBe(false)
      expect(latestAuth.getCurrentSessionVersion()).toBe(versionAfterSignedIn)
      expect(screen.getByTestId('ins-token').textContent).toBe(
        'mock-token-bf07-v2',
      )
      expect(latestAuth.isSessionUncertainNow()).toBe(false)
      expect(screen.getByTestId('ins-feedback-title').textContent).toBe(
        '로그인 성공',
      )
    })

    it('BF-07B: v1/v2 정상 로그인 완료 후 실제 고객 상세 조회가 성공하고 후속 TOKEN_REFRESHED(v3)에서도 기존 고객 데이터가 유지된다', async () => {
      const { controller } = await renderAnonymousApp()
      const loginDeferredA = createDeferred()
      controller.setSignInHandler(() => loginDeferredA.promise)

      const sessionV1 = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-bf07b-v1',
      )
      const sessionV2 = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-bf07b-v2',
      )
      const sessionV3 = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-bf07b-v3',
      )

      const form = fillLoginForm(
        MOCK_USERS.authorized.email,
        MOCK_DUMMY_CREDENTIAL,
      )
      await act(async () => {
        fireEvent.submit(form)
      })
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionV1)
      })
      await act(async () => {
        controller.emitAuthEvent('TOKEN_REFRESHED', sessionV2)
      })
      await act(async () => {
        loginDeferredA.resolve({
          data: { session: sessionV1, user: sessionV1.user },
          error: null,
        })
      })

      // 정상 로그인 완료 이후 고객 상세 조회 실행 및 성공 확인
      navigateToMenu('고객 상세 조회')
      const customerPanel = getDetailPanel('customers')
      fireEvent.click(
        within(customerPanel).getByRole('button', { name: '데이터 조회' }),
      )
      const pending = controller.getPendingSelectRequests('customers_practice')
      expect(pending).toHaveLength(1)

      await act(async () => {
        pending[0].deferred.resolve({
          data: MOCK_FIXTURES.customers,
          error: null,
          status: 200,
        })
      })
      expect(within(customerPanel).getByText('[MOCK] 김시험')).toBeTruthy()

      // 정상 인증 상태에서 후속 TOKEN_REFRESHED(v3) 발생 → 기존 고객 데이터 유지 및 추가 조회 없음
      await act(async () => {
        controller.emitAuthEvent('TOKEN_REFRESHED', sessionV3)
      })
      expect(
        within(getDetailPanel('customers')).getByText('[MOCK] 김시험'),
      ).toBeTruthy()
      expect(
        controller.getPendingSelectRequests('customers_practice'),
      ).toHaveLength(1)
    })
  })

  describe('BF-08 (FC-BF-05): 동일 사용자 토큰 불일치·토큰 누락 vs 정상 토큰 갱신 구분', () => {
    it('BF-08A: 동일 사용자라도 SDK와 Context 토큰이 불일치하거나 한쪽 토큰이 누락되면 인증 불확실로 조회를 차단한다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA1 = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-bf08-stale',
      )
      const sessionA2 = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-bf08-active',
      )
      const loginDeferredA = createDeferred()
      controller.setSignInHandler(() => loginDeferredA.promise)

      // 1. 로그인 A 시작 → 외부 탭에서 동일 사용자 다른 세션(sessionA2) 확정 → 구 로그인 A(sessionA1) 완료 시 SDK는 sessionA1 보유
      const form = fillLoginForm(
        MOCK_USERS.authorized.email,
        MOCK_DUMMY_CREDENTIAL,
      )
      await act(async () => {
        fireEvent.submit(form)
      })
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionA2)
      })

      controller.setGetSessionHandler(async () => ({
        data: { session: sessionA1 },
        error: null,
      }))
      navigateToMenu('보안 시험 (HEAD)')
      await act(async () => {
        loginDeferredA.resolve({
          data: { session: sessionA1, user: sessionA1.user },
          error: null,
        })
      })

      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
      const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
      expect(headBtn.disabled).toBe(true)
      fireEvent.click(headBtn)
      expect(controller.getPendingHeadRequests()).toHaveLength(0)

      // 2. SDK 반환 세션의 access_token이 누락된 상태에서 재확인 시에도 일관성 미확정으로 차단 유지
      controller.setGetSessionHandler(async () => ({
        data: {
          session: {
            access_token: null,
            user: { ...MOCK_USERS.authorized },
          },
        },
        error: null,
      }))
      const reverifyBtn = screen.getByRole('button', {
        name: '세션 상태 다시 확인',
      })
      await act(async () => {
        fireEvent.click(reverifyBtn)
      })

      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
      expect(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }).disabled,
      ).toBe(true)

      // 3. SDK와 Context 토큰이 정확히 일치함을 확인한 뒤 정상 복구
      controller.setGetSessionHandler(async () => ({
        data: { session: sessionA2 },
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
    })
  })

  describe('BF-09 (CR-BF-04 / FC-BF-02): 실제 SDK 지연 SIGNED_IN 이벤트 및 신규 로그인 공존 경합', () => {
    it('BF-09A: 로그인 A 지연 중 사용자 B 인증 후 SDK 지연 SIGNED_IN(A) 및 로그인 A 완료 시 콜백 내 SDK 호출 없이 즉시 조회를 제한한다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-bf09a-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-bf09a-b',
      )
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
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })

      const getSessionBefore = controller.mocks.getSession.mock.calls.length
      const signOutBefore = controller.mocks.signOut.mock.calls.length

      // 단계 3~4: SDK가 세션 A를 저장하고 지연 SIGNED_IN(A) 발행
      navigateToMenu('보안 시험 (HEAD)')
      controller.setGetSessionHandler(async () => ({
        data: { session: sessionA },
        error: null,
      }))
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionA)
      })

      // 콜백 내부 SDK 재호출 금지 확인
      expect(controller.mocks.getSession.mock.calls.length).toBe(
        getSessionBefore,
      )
      expect(controller.mocks.signOut.mock.calls.length).toBe(signOutBefore)
      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
      expect(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }).disabled,
      ).toBe(true)

      // 단계 5: 로그인 A Promise 반환 후에도 요청 제한 유지
      await act(async () => {
        loginDeferredA.resolve({
          data: { session: sessionA, user: sessionA.user },
          error: null,
        })
      })

      const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
      expect(headBtn.disabled).toBe(true)
      fireEvent.click(headBtn)
      expect(controller.getPendingHeadRequests()).toHaveLength(0)

      // 안전 로그아웃으로 복구 확인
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
      expect(screen.getByText('로그아웃 완료')).toBeTruthy()
      expect(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }).disabled,
      ).toBe(false)
    })

    it('BF-09B (FC-BF-02): 신규 로그인 B가 pending이고 이전 로그인 A가 미정산 상태일 때 오래된 SIGNED_IN(A)가 B를 취소하거나 A를 확정하지 않는다', async () => {
      const controller = getController()
      controller.setGetSessionHandler(async () => ({
        data: { session: null },
        error: null,
      }))

      let latestAuth = null
      render(
        <AuthProvider>
          <AuthInspector
            onContext={(ctx) => {
              latestAuth = ctx
            }}
          />
        </AuthProvider>,
      )
      await act(async () => {})

      const loginDeferredA = createDeferred()
      const loginDeferredB = createDeferred()
      let callIndex = 0
      controller.setSignInHandler(() => {
        callIndex += 1
        return callIndex === 1 ? loginDeferredA.promise : loginDeferredB.promise
      })

      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-bf09b-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-bf09b-b',
      )

      // 1. 로그인 A 시작 → SIGNED_OUT으로 대체(supersededInFlightLoginsRef에 미정산 A 보관)
      let promiseA = null
      await act(async () => {
        promiseA = latestAuth.login(
          MOCK_USERS.authorized.email,
          MOCK_DUMMY_CREDENTIAL,
        )
      })
      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
      })

      // 2. 신규 로그인 B 시작 (pendingLoginContextRef에 B 존재 + 미정산 A 공존)
      let promiseB = null
      await act(async () => {
        promiseB = latestAuth.login(
          MOCK_USERS.unauthorized.email,
          MOCK_DUMMY_CREDENTIAL_NEW,
        )
      })
      expect(screen.getByTestId('ins-submitting').textContent).toBe('true')

      // 3. 오래된 SIGNED_IN(A) 도착 → 신규 로그인 B는 취소되지 않으며 A를 정상 확정하지 않고 보수적 제한 진입
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionA)
      })

      expect(screen.getByTestId('ins-submitting').textContent).toBe('true')
      expect(latestAuth.isSessionUncertainNow()).toBe(true)
      expect(screen.getByTestId('ins-email').textContent).not.toBe(
        MOCK_USERS.authorized.email,
      )

      // 4. 오래된 로그인 A Promise 완료 → 신규 로그인 B에 간섭 없음
      await act(async () => {
        loginDeferredA.resolve({
          data: { session: sessionA, user: sessionA.user },
          error: null,
        })
        await promiseA
      })
      expect(screen.getByTestId('ins-submitting').textContent).toBe('true')

      // 5. 신규 로그인 B 완료 (SDK가 B 보유 확인 전까지 안전 제한 유지 후 명시 재확인으로 정상 복구)
      controller.setGetSessionHandler(async () => ({
        data: { session: sessionB },
        error: null,
      }))
      await act(async () => {
        loginDeferredB.resolve({
          data: { session: sessionB, user: sessionB.user },
          error: null,
        })
        await promiseB
      })
      expect(screen.getByTestId('ins-submitting').textContent).toBe('false')
      expect(screen.getByTestId('ins-email').textContent).toBe(
        MOCK_USERS.unauthorized.email,
      )

      await act(async () => {
        await latestAuth.reverifySession()
      })
      expect(latestAuth.isSessionUncertainNow()).toBe(false)
    })
  })

  it('BF-10 (CR-BF-02 / FC-BF-03): SDK 세션 재확인 대기 중 동일 틱 포함 HEAD·고객·상품·주문 4종 신규 요청을 0건 차단하고 기존 지연 응답을 재노출하지 않는다', async () => {
    const resetSubCase = () => {
      cleanup()
      getController().reset()
      window.history.replaceState(null, '', '/')
    }

    const setupStaleRaceToRoute = async (routeMenuLabel, suffix) => {
      resetSubCase()
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        `mock-token-bf10-a-${suffix}`,
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        `mock-token-bf10-b-${suffix}`,
      )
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
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })

      navigateToMenu(routeMenuLabel)
      return { controller, sessionA, sessionB, loginDeferredA }
    }

    // ------------------------------------------------------------------
    // 유형 A: 동일 틱 유휴 버튼 동기 차단 — HEAD·고객·상품·주문 4종 개별 마운트 검증
    // ------------------------------------------------------------------
    const syncCases = [
      {
        key: 'security',
        menuLabel: '보안 시험 (HEAD)',
        preparePreExisting: async (controller) => {
          const headBtn = screen.getByRole('button', {
            name: 'API 연결 시험 실행',
          })
          fireEvent.click(headBtn)
          const initialHead = controller.getPendingHeadRequests()
          expect(initialHead).toHaveLength(3)
          await act(async () => {
            initialHead[0].deferred.resolve({
              count: 0,
              error: null,
              status: 200,
            })
            initialHead[1].deferred.resolve({
              count: 0,
              error: null,
              status: 200,
            })
            initialHead[2].deferred.resolve({
              count: 0,
              error: null,
              status: 200,
            })
          })
          expect(screen.getByText('미허용 인증 사용자 기준 일치')).toBeTruthy()
        },
        getTargetButton: () =>
          screen.getByRole('button', { name: 'API 연결 시험 실행' }),
        getRequestCount: (controller) =>
          controller.getPendingHeadRequests().length,
        expectedRecoveryDelta: 3,
        assertDuringReconcile: () => {
          expect(screen.queryByText('미허용 인증 사용자 기준 일치')).toBeNull()
          expect(
            screen.getByRole('button', { name: 'API 연결 시험 실행' }).disabled,
          ).toBe(true)
        },
      },
      {
        key: 'customers',
        menuLabel: '고객 상세 조회',
        getTargetButton: () =>
          within(getDetailPanel('customers')).getByRole('button', {
            name: '데이터 조회',
          }),
        getRequestCount: (controller) =>
          controller.getPendingSelectRequests('customers_practice').length,
        expectedRecoveryDelta: 1,
        assertDuringReconcile: () => {
          expect(document.getElementById('customers-page-title')).toBeNull()
        },
      },
      {
        key: 'products',
        menuLabel: '상품 상세 조회',
        getTargetButton: () =>
          within(getDetailPanel('products')).getByRole('button', {
            name: '데이터 조회',
          }),
        getRequestCount: (controller) =>
          controller.getPendingSelectRequests('products_practice').length,
        expectedRecoveryDelta: 1,
        assertDuringReconcile: () => {
          expect(document.getElementById('products-page-title')).toBeNull()
        },
      },
      {
        key: 'orders',
        menuLabel: '주문 상세 조회',
        getTargetButton: () =>
          within(getDetailPanel('orders')).getByRole('button', {
            name: '데이터 조회',
          }),
        getRequestCount: (controller) =>
          controller.getPendingSelectRequests('orders_practice').length,
        expectedRecoveryDelta: 1,
        assertDuringReconcile: () => {
          expect(document.getElementById('orders-page-title')).toBeNull()
        },
      },
    ]

    for (const syncCase of syncCases) {
      const { controller, sessionA, sessionB, loginDeferredA } =
        await setupStaleRaceToRoute(syncCase.menuLabel, syncCase.key)

      if (syncCase.preparePreExisting) {
        await syncCase.preparePreExisting(controller)
      }

      const targetBtn = syncCase.getTargetButton()
      expect(targetBtn.isConnected).toBe(true)
      expect(targetBtn.disabled).toBe(false)

      const countBeforeSyncClick = syncCase.getRequestCount(controller)
      const reconcileGetSessionDeferred = createDeferred()
      controller.setGetSessionHandler(() => reconcileGetSessionDeferred.promise)

      await act(async () => {
        loginDeferredA.resolve({
          data: { session: sessionA, user: sessionA.user },
          error: null,
        })
        // loginDeferredA의 마이크로태스크에서 SDK_RECONCILE_PENDING 동기 설정 직후
        // React 리렌더 전(버튼이 여전히 DOM 연결·활성 유휴 상태) 동일 틱 클릭
        await Promise.resolve()
        expect(targetBtn.isConnected).toBe(true)
        expect(targetBtn.disabled).toBe(false)
        targetBtn.click()
      })

      // 동기 가드 차단 확인: 신규 요청 0건 증가 + 불확실 제한 안내 표시
      expect(syncCase.getRequestCount(controller)).toBe(countBeforeSyncClick)
      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
      syncCase.assertDuringReconcile()

      // 정상 복구 대조군: SDK=B 일치 확인 후 동일 경로 버튼 재클릭 시 실제 요청 정상 시작
      await act(async () => {
        reconcileGetSessionDeferred.resolve({
          data: { session: sessionB },
          error: null,
        })
      })
      expect(screen.queryByText('인증 상태 확인 필요')).toBeNull()

      const recoveredBtn = syncCase.getTargetButton()
      expect(recoveredBtn.disabled).toBe(false)
      fireEvent.click(recoveredBtn)
      expect(syncCase.getRequestCount(controller)).toBe(
        countBeforeSyncClick + syncCase.expectedRecoveryDelta,
      )
    }

    // ------------------------------------------------------------------
    // 유형 B-1: 재확인 대기 중 기존 진행 중 고객 성공 응답 폐기 검증
    // ------------------------------------------------------------------
    {
      const { controller, sessionA, sessionB, loginDeferredA } =
        await setupStaleRaceToRoute('고객 상세 조회', 'pending-customer')

      const customerBtn = within(getDetailPanel('customers')).getByRole(
        'button',
        { name: '데이터 조회' },
      )
      fireEvent.click(customerBtn)
      const pendingCustomers =
        controller.getPendingSelectRequests('customers_practice')
      expect(pendingCustomers).toHaveLength(1)

      const reconcileGetSessionDeferred = createDeferred()
      controller.setGetSessionHandler(() => reconcileGetSessionDeferred.promise)

      await act(async () => {
        loginDeferredA.resolve({
          data: { session: sessionA, user: sessionA.user },
          error: null,
        })
      })
      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()

      await act(async () => {
        pendingCustomers[0].deferred.resolve({
          data: MOCK_FIXTURES.customers,
          error: null,
          status: 200,
        })
      })
      expect(screen.queryByText('[MOCK] 김시험')).toBeNull()

      await act(async () => {
        reconcileGetSessionDeferred.resolve({
          data: { session: sessionB },
          error: null,
        })
      })
      expect(screen.queryByText('인증 상태 확인 필요')).toBeNull()
      expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
    }

    // ------------------------------------------------------------------
    // 유형 B-2: 재확인 대기 중 기존 진행 중 상품 HTTP 500 오류 응답 폐기 검증
    // ------------------------------------------------------------------
    {
      const { controller, sessionA, sessionB, loginDeferredA } =
        await setupStaleRaceToRoute('상품 상세 조회', 'pending-product')

      const productBtn = within(getDetailPanel('products')).getByRole(
        'button',
        { name: '데이터 조회' },
      )
      fireEvent.click(productBtn)
      const pendingProducts =
        controller.getPendingSelectRequests('products_practice')
      expect(pendingProducts).toHaveLength(1)

      const reconcileGetSessionDeferred = createDeferred()
      controller.setGetSessionHandler(() => reconcileGetSessionDeferred.promise)

      await act(async () => {
        loginDeferredA.resolve({
          data: { session: sessionA, user: sessionA.user },
          error: null,
        })
      })
      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()

      await act(async () => {
        pendingProducts[0].deferred.resolve({
          data: null,
          error: { message: 'Internal Server Error', code: '500' },
          status: 500,
        })
      })
      expect(screen.queryByText('API 조회 실패')).toBeNull()
      expect(screen.queryByRole('alert')).toBeNull()

      await act(async () => {
        reconcileGetSessionDeferred.resolve({
          data: { session: sessionB },
          error: null,
        })
      })
      expect(screen.queryByText('인증 상태 확인 필요')).toBeNull()
      expect(screen.queryByText('API 조회 실패')).toBeNull()
    }
  })

  describe('BF-11 (CR-BF-03 / CR-BF-05 / FC-BF-07 / FC-BF-08): SDK 재확인 경합 무효화 및 TOKEN_REFRESHED 자동 해제 금지', () => {
    it('BF-11A: SDK 재확인 보류 중 TOKEN_REFRESHED 도착 시 구 재확인 응답을 폐기하고 자동 해제하지 않으며 명시 재확인으로 안전 복구한다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-bf11a-a',
      )
      const sessionB1 = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-bf11a-b1',
      )
      const sessionB2 = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-bf11a-b2',
      )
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

      // SDK 재확인 getSession 보류 시작
      navigateToMenu('보안 시험 (HEAD)')
      const staleRecheckDeferred = createDeferred()
      controller.setGetSessionHandler(() => staleRecheckDeferred.promise)

      await act(async () => {
        loginDeferredA.resolve({
          data: { session: sessionA, user: sessionA.user },
          error: null,
        })
      })
      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
      const recheckCallsBeforeRefresh =
        controller.mocks.getSession.mock.calls.length

      // 재확인 대기 중 TOKEN_REFRESHED(B2) 도착 → 자동 해제 금지 + 무한 재확인 금지
      await act(async () => {
        controller.emitAuthEvent('TOKEN_REFRESHED', sessionB2)
      })
      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
      expect(controller.mocks.getSession.mock.calls.length).toBe(
        recheckCallsBeforeRefresh,
      )

      // 오래된 getSession 응답(B1)이 뒤늦게 도착해도 authStateEpoch 불일치로 폐기 → 제한 유지
      await act(async () => {
        staleRecheckDeferred.resolve({
          data: { session: sessionB1 },
          error: null,
        })
      })
      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
      expect(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }).disabled,
      ).toBe(true)

      // 명시적 재확인('세션 상태 다시 확인')으로 최신 B2 일치 검증 후 정상 복구
      controller.setGetSessionHandler(async () => ({
        data: { session: sessionB2 },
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
    })

    it('BF-11B: SDK_USER_MISMATCH 불일치 상태에서 TOKEN_REFRESHED 또는 SIGNED_IN 이벤트 단독 수신으로 보호 상태가 자동 해제되지 않는다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-bf11b-a',
      )
      const sessionB1 = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-bf11b-b1',
      )
      const sessionB2 = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-bf11b-b2',
      )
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

      // SDK가 A를 반환하여 SDK_USER_MISMATCH 진입
      navigateToMenu('보안 시험 (HEAD)')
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
      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()

      // TOKEN_REFRESHED 및 외부 SIGNED_IN 단독 수신만으로 자동 해제 금지
      await act(async () => {
        controller.emitAuthEvent('TOKEN_REFRESHED', sessionB2)
      })
      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
      expect(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }).disabled,
      ).toBe(true)

      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB2)
      })
      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
      expect(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }).disabled,
      ).toBe(true)
    })
  })

  describe('BF-12 (CR-BF-08 / FC-BF-05 / FC-BF-08): null 세션 비대칭 불일치 차단 및 안전 복구', () => {
    it('BF-12A: Context가 인증 상태(사용자 B)이나 SDK getSession이 null이면 조회를 차단하고 안전 로그아웃 후 비인증 HEAD 시험이 복구된다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-bf12a-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-bf12a-b',
      )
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
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })

      // SDK getSession은 null, Context는 사용자 B → 엄격 불일치 차단
      navigateToMenu('보안 시험 (HEAD)')
      controller.setGetSessionHandler(async () => ({
        data: { session: null },
        error: null,
      }))
      await act(async () => {
        loginDeferredA.resolve({
          data: { session: sessionA, user: sessionA.user },
          error: null,
        })
      })

      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
      const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
      expect(headBtn.disabled).toBe(true)
      fireEvent.click(headBtn)
      expect(controller.getPendingHeadRequests()).toHaveLength(0)

      // 안전 로그아웃 완료 후 정상 비인증 HEAD 시험(401) 복구 확인
      controller.setSignOutHandler(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        return { error: null }
      })
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })

      const restoredHeadBtn = screen.getByRole('button', {
        name: 'API 연결 시험 실행',
      })
      expect(restoredHeadBtn.disabled).toBe(false)
      fireEvent.click(restoredHeadBtn)
      expect(controller.getPendingHeadRequests()).toHaveLength(3)
    })

    it('BF-12B: Context가 null(비로그인)이나 SDK getSession이 사용자 A를 보유하면 HEAD를 차단하고 안전 세션 초기화 및 재인증 후 정상 조회를 복구한다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-bf12b-a',
      )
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
        controller.emitAuthEvent('SIGNED_OUT', null)
      })

      // Context=null, SDK getSession=사용자 A → 엄격 불일치 차단
      navigateToMenu('보안 시험 (HEAD)')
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

      const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
      expect(headBtn.disabled).toBe(true)
      fireEvent.click(headBtn)
      expect(controller.getPendingHeadRequests()).toHaveLength(0)

      // 비로그인 UI에서 안전 세션 초기화(로그아웃 재시도) 실행 → 정상 비인증 HEAD 복구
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

      expect(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }).disabled,
      ).toBe(false)

      // 이어서 정상 재인증 후 고객 상세 조회 정상 복구 확인
      navigateToMenu('홈 (인증)')
      const freshSession = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-bf12b-fresh',
      )
      controller.setSignInHandler(async () => ({
        data: { session: freshSession, user: freshSession.user },
        error: null,
      }))
      const reloginForm = fillLoginForm(
        MOCK_USERS.authorized.email,
        MOCK_DUMMY_CREDENTIAL,
      )
      await act(async () => {
        fireEvent.submit(reloginForm)
      })

      navigateToMenu('고객 상세 조회')
      const customerPanel = getDetailPanel('customers')
      fireEvent.click(
        within(customerPanel).getByRole('button', { name: '데이터 조회' }),
      )
      const pending = controller.getPendingSelectRequests('customers_practice')
      expect(pending).toHaveLength(1)
      await act(async () => {
        pending[0].deferred.resolve({
          data: MOCK_FIXTURES.customers,
          error: null,
          status: 200,
        })
      })
      expect(within(customerPanel).getByText('[MOCK] 김시험')).toBeTruthy()
    })
  })
})
