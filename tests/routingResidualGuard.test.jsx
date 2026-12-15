import { StrictMode, useEffect } from 'react'
import { HashRouter } from 'react-router'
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
import { AppRoutes } from '../src/routes/AppRoutes'

const MOCK_DUMMY_PW_OLD = 'mock-residual-old-password'
const MOCK_DUMMY_PW_NEW = 'mock-residual-new-password'
const MOCK_DUMMY_PW_CYCLE2 = 'mock-residual-cycle2-password'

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
 * 비로그인 초기 상태의 App을 렌더링한다.
 *
 * @param {{ strictMode?: boolean }} [options]
 */
async function renderAnonymousApp({ strictMode = false } = {}) {
  const controller = getController()
  controller.setGetSessionHandler(async () => ({
    data: { session: null },
    error: null,
  }))

  const ui = strictMode ? (
    <StrictMode>
      <App />
    </StrictMode>
  ) : (
    <App />
  )
  const rendered = render(ui)
  await screen.findByRole('button', { name: '로그인' })
  return { ...rendered, controller }
}

/**
 * AuthPanel에 잔류 비밀번호와 표시 상태(showPassword=true)가 유지된 정상 인증 상태를 구성한다.
 * 실제 운영 UI 흐름(로그인 A 보류 중 타 사용자 B SIGNED_IN 확정 → A superseded)만 사용한다.
 *
 * @param {ReturnType<typeof createMockSupabaseController>} controller
 * @param {string} suffix
 */
async function setupAuthenticatedWithResidualInput(controller, suffix) {
  const sessionA = createMockSession(
    MOCK_USERS.authorized,
    `mock-token-rg-a-${suffix}`,
  )
  const sessionB = createMockSession(
    MOCK_USERS.unauthorized,
    `mock-token-rg-b-${suffix}`,
  )
  const loginDeferredA = createDeferred()
  controller.setSignInHandler(() => loginDeferredA.promise)

  const form = fillLoginForm(MOCK_USERS.authorized.email, MOCK_DUMMY_PW_OLD)
  const toggleBtn = screen.getByRole('button', { name: '비밀번호 표시' })
  fireEvent.click(toggleBtn)
  expect(screen.getByLabelText('비밀번호').value).toBe(MOCK_DUMMY_PW_OLD)
  expect(screen.getByLabelText('비밀번호').type).toBe('text')

  await act(async () => {
    fireEvent.submit(form)
  })
  await act(async () => {
    controller.emitAuthEvent('SIGNED_IN', sessionB)
  })
  // A가 superseded 오류로 정리되어도 B 인증 중에는 비밀번호/표시 상태가 지워지지 않고 유지됨
  await act(async () => {
    loginDeferredA.resolve({
      data: { session: null, user: null },
      error: { message: 'Invalid login credentials' },
    })
  })

  expect(screen.getByRole('button', { name: '로그아웃' })).toBeTruthy()
  return { sessionA, sessionB }
}

/**
 * 단일 AuthProvider 인스턴스 내부에서 AppRoutes와 동일한 컨텍스트를 직접 관측하기 위한 소비자.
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

describe('V3.0 Phase C Step C-2BC3-R1 — 라우팅 잔여 결함 재현 및 집중 회귀 시험 (RG-01~RG-12)', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('RV-C2BC3-01: SecurityPage 초기 인증 확인(isAuthLoading) 중 HEAD 차단', () => {
    it('RG-01: 초기 getSession Pending 상태에서 /security 직접 진입 시 Loading 안내가 표시되고 HEAD 버튼이 비활성화된다', () => {
      const controller = getController()
      const initGetSessionDeferred = createDeferred()
      controller.setGetSessionHandler(() => initGetSessionDeferred.promise)

      window.history.replaceState(null, '', '/#/security')
      render(<App />)

      // 1. 초기 getSession 호출 및 Pending 상태 확인
      expect(controller.mocks.getSession).toHaveBeenCalledTimes(1)
      expect(window.location.hash).toBe('#/security')

      // 2. Loading 안내 표시 확인
      expect(
        screen.getByText('로그인 세션을 확인하고 있습니다...'),
      ).toBeTruthy()
      expect(
        screen.getByText(
          '세션 확인이 완료된 뒤 API 연결 시험을 실행할 수 있습니다.',
        ),
      ).toBeTruthy()

      // 3. HEAD 실행 버튼 비활성화 검증
      const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
      expect(headBtn.disabled).toBe(true)
      expect(controller.getPendingHeadRequests()).toHaveLength(0)
    })

    it('RG-02: 초기 인증 확인 미완료 상태에서 HEAD 실행 시도 시 버튼 비활성화 차단 및 방어적 모의 클릭 내부 가드 차단 모두 0건을 유지한다', () => {
      const controller = getController()
      const initGetSessionDeferred = createDeferred()
      controller.setGetSessionHandler(() => initGetSessionDeferred.promise)

      window.history.replaceState(null, '', '/#/security')
      render(<App />)

      const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })

      // 1. 정상 UI 경로: 버튼 disabled=true에 의한 차단 확인
      expect(headBtn.disabled).toBe(true)
      fireEvent.click(headBtn)
      expect(controller.getPendingHeadRequests()).toHaveLength(0)

      // 2. [방어적 모의시험] DOM disabled 속성을 인위적으로 해제해 클릭하더라도
      //    handleRunApiTest 내부 isAuthBusy || isAuthBusyNow() 동기 가드가 HEAD 요청을 0건 차단함을 구분 검증
      headBtn.disabled = false
      expect(headBtn.disabled).toBe(false)
      fireEvent.click(headBtn)
      expect(controller.getPendingHeadRequests()).toHaveLength(0)
    })

    it('RG-03: 동일 /security 직접 진입 시나리오에서 정상 session:null 복원 후 Loading이 해제되고 HEAD 3건 실행 및 비인증 401/null 응답이 표시된다', async () => {
      const controller = getController()
      const initGetSessionDeferred = createDeferred()
      controller.setGetSessionHandler(() => initGetSessionDeferred.promise)

      window.history.replaceState(null, '', '/#/security')
      render(<App />)

      expect(
        screen.getByText('로그인 세션을 확인하고 있습니다...'),
      ).toBeTruthy()
      expect(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }).disabled,
      ).toBe(true)

      // 정상 비인증(session: null) 초기 복원 완료
      await act(async () => {
        initGetSessionDeferred.resolve({
          data: { session: null },
          error: null,
        })
      })

      expect(
        screen.queryByText('로그인 세션을 확인하고 있습니다...'),
      ).toBeNull()
      const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
      expect(headBtn.disabled).toBe(false)

      // 명시적 실행 후 3개 HEAD 요청 발생 확인
      fireEvent.click(headBtn)
      const headRequests = controller.getPendingHeadRequests()
      expect(headRequests).toHaveLength(3)

      // 정상 비인증 401 / count: null 응답 반환 및 화면 표시 확인
      await act(async () => {
        headRequests[0].deferred.resolve({
          count: null,
          error: { message: 'permission denied for table', code: '42501' },
          status: 401,
        })
        headRequests[1].deferred.resolve({
          count: null,
          error: { message: 'permission denied for table', code: '42501' },
          status: 401,
        })
        headRequests[2].deferred.resolve({
          count: null,
          error: { message: 'permission denied for table', code: '42501' },
          status: 401,
        })
      })

      expect(screen.getAllByText('없음 (null)')).toHaveLength(3)
      expect(screen.getAllByText('401')).toHaveLength(3)
      expect(
        screen.getByText('비로그인 상태에서 3개 테이블 모두 접근 차단됨'),
      ).toBeTruthy()
    })
  })

  describe('RV-C2BC3-02: HomePage 인증 세션 유지 불확실 복구 UI', () => {
    it('RG-04: 인증 세션 유지 불확실 상태에서 HomePage(/)에 복구 배너와 명시적 세션 재확인 버튼이 표시되어야 하며 정상 대조군에는 표시되지 않아야 한다', async () => {
      // [대조군 1] 정상 비로그인 상태: 복구 버튼 미표시
      const { controller } = await renderAnonymousApp()
      expect(
        screen.queryByRole('button', { name: '세션 상태 다시 확인' }),
      ).toBeNull()
      expect(
        screen.queryByRole('button', { name: '세션 초기화 (로그아웃 재시도)' }),
      ).toBeNull()

      // [대조군 2] 정상 인증 상태: 복구 버튼 미표시
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-rg04-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-rg04-b',
      )
      const loginDeferredA = createDeferred()
      controller.setSignInHandler(() => loginDeferredA.promise)

      const form = fillLoginForm(MOCK_USERS.authorized.email, MOCK_DUMMY_PW_OLD)
      await act(async () => {
        fireEvent.submit(form)
      })
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })
      expect(
        screen.queryByRole('button', { name: '세션 상태 다시 확인' }),
      ).toBeNull()

      // [결함 재현] 기존 AuthProvider 보호 흐름으로 인증 세션(B) 유지 불확실 상태 진입 (HomePage 유지)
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

      // HomePage(/)를 유지한 상태에서 불확실 복구 배너 및 명시적 세션 재확인 버튼 존재 검증
      expect(window.location.hash === '' || window.location.hash === '#/').toBe(
        true,
      )
      expect(
        screen.getByRole('button', { name: '세션 상태 다시 확인' }),
      ).toBeTruthy()
      expect(
        screen.getByText(
          '로컬 인증 상태를 확인할 수 없어 상세 데이터 조회를 일시 제한했습니다.',
        ),
      ).toBeTruthy()
    })

    it('RG-05: HomePage(/) 인증 유지 불확실 상태가 정상 로그인으로 오안내되지 않아야 하며 Home 내 명시적 재확인으로 복구되어야 한다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-rg05-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-rg05-b',
      )
      const loginDeferredA = createDeferred()
      controller.setSignInHandler(() => loginDeferredA.promise)

      const form = fillLoginForm(MOCK_USERS.authorized.email, MOCK_DUMMY_PW_OLD)
      await act(async () => {
        fireEvent.submit(form)
      })
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })

      // SDK가 A를 반환하여 인증 세션(B) 유지 + SDK_USER_MISMATCH 불확실 상태 진입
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

      // 1. 불확실 상태가 정상 로그인 상태로 오안내되지 않아야 함
      expect(screen.queryByText('로그인 세션 활성')).toBeNull()
      expect(screen.queryByText('인증됨 (로그인 상태)')).toBeNull()

      // 2. HomePage 내 명시적 세션 재확인 버튼 클릭 및 SDK 일치 응답으로 정상 복구 검증
      const reverifyBtn = screen.getByRole('button', {
        name: '세션 상태 다시 확인',
      })
      const getSessionBefore = controller.mocks.getSession.mock.calls.length
      controller.setGetSessionHandler(async () => ({
        data: { session: sessionB },
        error: null,
      }))

      await act(async () => {
        fireEvent.click(reverifyBtn)
      })

      expect(controller.mocks.getSession.mock.calls.length).toBe(
        getSessionBefore + 1,
      )
      expect(screen.queryByText('인증 상태 확인 필요')).toBeNull()
      expect(screen.getByText('인증됨 (로그인 상태)')).toBeTruthy()
    })
  })

  describe('RV-C2BC3-03: AuthPanel 지연 초기화 경합 (RG-06~RG-10)', () => {
    it('RG-06: 정상 공통 로그아웃 완료 이후 기존 잔류 비밀번호와 비밀번호 표시 상태가 독립적으로 초기화된다', async () => {
      const { controller } = await renderAnonymousApp()
      await setupAuthenticatedWithResidualInput(controller, 'rg06')

      controller.setSignOutHandler(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        return { error: null }
      })

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })

      const passwordField = screen.getByLabelText('비밀번호')
      const toggleBtn = screen.getByRole('button', { name: '비밀번호 표시' })
      expect(passwordField.value).toBe('')
      expect(passwordField.type).toBe('password')
      expect(toggleBtn.getAttribute('aria-pressed')).toBe('false')
    })

    it('RG-07: SIGNED_OUT 선행 후 signOut Pending 동안 사용자가 새로 입력한 비밀번호와 표시 상태가 signOut 완료 후에도 보존된다', async () => {
      const { controller } = await renderAnonymousApp()
      await setupAuthenticatedWithResidualInput(controller, 'rg07')

      const signOutDeferred = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred.promise)

      // 1. 공통 헤더 로그아웃 시작 (LOGOUT_START 스냅샷 캡처 + signOut 보류)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })
      expect(screen.getByRole('button', { name: '로그아웃 중...' })).toBeTruthy()

      // 2. signOut 응답 대기 중 SIGNED_OUT 이벤트 선행 도착 → 로그인 폼 노출 및 입력 가능
      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
      })

      const passwordField = screen.getByLabelText('비밀번호')
      expect(passwordField.disabled).toBe(false)

      // 3. 사용자가 새 비밀번호를 입력하고 비밀번호 표시 토글을 조작
      fireEvent.change(passwordField, { target: { value: MOCK_DUMMY_PW_NEW } })
      // 기존 showPassword=true에서 숨기기 → 다시 표시로 토글해 toggleSeq 증가 및 text 상태 확정
      const hideBtn = screen.getByRole('button', { name: '비밀번호 숨기기' })
      fireEvent.click(hideBtn)
      const showBtn = screen.getByRole('button', { name: '비밀번호 표시' })
      fireEvent.click(showBtn)

      expect(screen.getByLabelText('비밀번호').value).toBe(MOCK_DUMMY_PW_NEW)
      expect(screen.getByLabelText('비밀번호').type).toBe('text')

      // 4. 보류 중이던 signOut 완료 → 신규 비밀번호 및 표시 상태 모두 보존되어야 함
      await act(async () => {
        signOutDeferred.resolve({ error: null })
      })

      expect(screen.getByLabelText('비밀번호').value).toBe(MOCK_DUMMY_PW_NEW)
      expect(screen.getByLabelText('비밀번호').type).toBe('text')
      expect(
        screen
          .getByRole('button', { name: '비밀번호 숨기기' })
          .getAttribute('aria-pressed'),
      ).toBe('true')
    })

    it('RG-08A [제어된 스케줄링 모의시험]: queueMicrotask 지연 초기화 실행 전 사용자가 새로 입력한 비밀번호와 표시 상태가 훼손되지 않는다', async () => {
      const { controller } = await renderAnonymousApp()
      await setupAuthenticatedWithResidualInput(controller, 'rg08a')

      const queuedCallbacks = []
      const originalQueueMicrotask = globalThis.queueMicrotask
      const queueSpy = vi
        .spyOn(globalThis, 'queueMicrotask')
        .mockImplementation((cb) => {
          queuedCallbacks.push(cb)
        })

      try {
        controller.setSignOutHandler(async () => {
          controller.emitAuthEvent('SIGNED_OUT', null)
          return { error: null }
        })

        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
        })

        expect(queuedCallbacks.length).toBeGreaterThanOrEqual(1)

        // 예약된 지연 초기화 콜백 실행 전 사용자가 새 비밀번호 입력 및 표시 토글
        const passwordField = screen.getByLabelText('비밀번호')
        fireEvent.change(passwordField, {
          target: { value: MOCK_DUMMY_PW_NEW },
        })
        fireEvent.click(
          screen.getByRole('button', { name: '비밀번호 숨기기' }),
        )
        fireEvent.click(screen.getByRole('button', { name: '비밀번호 표시' }))

        // 제어된 스케줄링: 보류했던 마이크로태스크 일괄 실행
        await act(async () => {
          while (queuedCallbacks.length > 0) {
            const fn = queuedCallbacks.shift()
            fn()
          }
        })

        expect(screen.getByLabelText('비밀번호').value).toBe(MOCK_DUMMY_PW_NEW)
        expect(screen.getByLabelText('비밀번호').type).toBe('text')
      } finally {
        queueSpy.mockRestore()
        globalThis.queueMicrotask = originalQueueMicrotask
      }
    })

    it('RG-08B [제어된 스케줄링 모의시험]: 지연 초기화 예약 후 신규 로그인 진행 또는 인증 불확실 전이 시 이전 마이크로태스크가 신규 입력을 초기화하지 않는다', async () => {
      const { controller } = await renderAnonymousApp()
      await setupAuthenticatedWithResidualInput(controller, 'rg08b')

      const queuedCallbacks = []
      const queueSpy = vi
        .spyOn(globalThis, 'queueMicrotask')
        .mockImplementation((cb) => {
          queuedCallbacks.push(cb)
        })

      try {
        controller.setSignOutHandler(async () => {
          controller.emitAuthEvent('SIGNED_OUT', null)
          return { error: null }
        })

        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
        })
        expect(queuedCallbacks.length).toBeGreaterThanOrEqual(1)

        // 예약된 마이크로태스크 실행 전 신규 로그인 제출(isAuthBusyNow=true 진입)
        const nextLoginDeferred = createDeferred()
        controller.setSignInHandler(() => nextLoginDeferred.promise)
        const form = fillLoginForm(
          MOCK_USERS.authorized.email,
          MOCK_DUMMY_PW_NEW,
        )
        await act(async () => {
          fireEvent.submit(form)
        })

        // 이전 로그아웃 마이크로태스크 실행 → isAuthBusyNow() 및 editSeq 가드로 차단되어야 함
        await act(async () => {
          while (queuedCallbacks.length > 0) {
            const fn = queuedCallbacks.shift()
            fn()
          }
        })

        expect(screen.getByLabelText('비밀번호').value).toBe(MOCK_DUMMY_PW_NEW)
        expect(screen.getByLabelText('비밀번호').type).toBe('text')

        // 신규 로그인 완료 후 정리
        await act(async () => {
          nextLoginDeferred.resolve({
            data: { session: null, user: null },
            error: { message: 'Invalid login credentials' },
          })
        })
      } finally {
        queueSpy.mockRestore()
      }
    })

    it('RG-09A: AuthPanel A 언마운트 후 AuthPanel B 마운트 시 A의 이전 로그인 완료가 B의 신규 입력값과 표시 상태에 영향을 주지 않는다', async () => {
      const { controller } = await renderAnonymousApp()
      const loginDeferredA = createDeferred()
      controller.setSignInHandler(() => loginDeferredA.promise)

      // 1. AuthPanel A에서 로그인 A 시작 (보류)
      const formA = fillLoginForm(
        MOCK_USERS.authorized.email,
        MOCK_DUMMY_PW_OLD,
      )
      await act(async () => {
        fireEvent.submit(formA)
      })

      // 2. /security로 이동하여 AuthPanel A 언마운트 → SIGNED_OUT으로 제출 잠금 해제 → / 복귀(AuthPanel B 마운트)
      navigateToMenu('보안 시험 (HEAD)')
      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
      })
      navigateToMenu('홈 (인증)')

      // 3. 새 AuthPanel B에 새 비밀번호 입력 및 표시 토글
      const passwordFieldB = screen.getByLabelText('비밀번호')
      fireEvent.change(passwordFieldB, { target: { value: MOCK_DUMMY_PW_NEW } })
      fireEvent.click(screen.getByRole('button', { name: '비밀번호 표시' }))
      expect(passwordFieldB.value).toBe(MOCK_DUMMY_PW_NEW)
      expect(passwordFieldB.type).toBe('text')

      // 4. 언마운트된 A의 지연 로그인 Promise 완료 → B의 입력값·표시 상태 100% 보존
      await act(async () => {
        loginDeferredA.resolve({
          data: { session: null, user: null },
          error: { message: 'Invalid login credentials' },
        })
      })

      expect(screen.getByLabelText('비밀번호').value).toBe(MOCK_DUMMY_PW_NEW)
      expect(screen.getByLabelText('비밀번호').type).toBe('text')
    })

    it('RG-09B: AuthPanel A 언마운트 후 AuthPanel B 마운트 시 A 시점 로그아웃 완료가 B의 신규 입력값과 표시 상태에 영향을 주지 않는다', async () => {
      const { controller } = await renderAnonymousApp()
      await setupAuthenticatedWithResidualInput(controller, 'rg09b')

      const signOutDeferred = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred.promise)

      // 1. AuthPanel A가 마운트된 상태에서 공통 로그아웃 시작(보류)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })

      // 2. /security 이동(AuthPanel A 언마운트) → SIGNED_OUT 선행 → / 복귀(AuthPanel B 마운트)
      navigateToMenu('보안 시험 (HEAD)')
      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
      })
      navigateToMenu('홈 (인증)')

      // 3. 새 AuthPanel B에 새 비밀번호 입력 및 표시 토글
      const passwordFieldB = screen.getByLabelText('비밀번호')
      fireEvent.change(passwordFieldB, { target: { value: MOCK_DUMMY_PW_NEW } })
      fireEvent.click(screen.getByRole('button', { name: '비밀번호 표시' }))
      expect(passwordFieldB.value).toBe(MOCK_DUMMY_PW_NEW)
      expect(passwordFieldB.type).toBe('text')

      // 4. 보류 중이던 signOut 완료 → B의 입력값·표시 상태 100% 보존
      await act(async () => {
        signOutDeferred.resolve({ error: null })
      })

      expect(screen.getByLabelText('비밀번호').value).toBe(MOCK_DUMMY_PW_NEW)
      expect(screen.getByLabelText('비밀번호').type).toBe('text')
    })

    it('RG-10: StrictMode Effect 세대 변경, 이전 로그아웃 실패, 불확실 진입 및 반복 로그아웃 시 이전 스냅샷이 재사용되지 않는다', async () => {
      const { controller } = await renderAnonymousApp({ strictMode: true })
      const { sessionB } = await setupAuthenticatedWithResidualInput(
        controller,
        'rg10',
      )

      // 1. 이전 로그아웃 실패 (getSession은 기존 sessionB 유지) → 스냅샷 폐기 검증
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
      expect(screen.getByText('로그아웃 실패')).toBeTruthy()

      // 2. 로그아웃 실패 + getSession 예외 → 불확실 상태 진입 시 스냅샷 폐기 검증
      controller.setGetSessionHandler(async () => {
        throw new Error('Mock storage unavailable')
      })
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })
      expect(
        screen.getByText(/로컬 세션 상태도 확인하지 못해 상세 조회를 일시 제한했습니다/),
      ).toBeTruthy()

      // 3. 안전 로그아웃 성공 후 새 비밀번호 입력·표시 토글 → 이전 실패/불확실 스냅샷 잔존 간섭 없음 확인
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
      expect(screen.getByLabelText('비밀번호').value).toBe('')
      expect(screen.getByLabelText('비밀번호').type).toBe('password')

      // 4. 2회차 반복 로그인 → 로그아웃 사이클에서 정상 초기화 확인
      const session2 = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-rg10-cycle2',
      )
      const loginDeferred2 = createDeferred()
      controller.setSignInHandler(() => loginDeferred2.promise)

      const form2 = fillLoginForm(
        MOCK_USERS.authorized.email,
        MOCK_DUMMY_PW_CYCLE2,
      )
      fireEvent.click(screen.getByRole('button', { name: '비밀번호 표시' }))
      await act(async () => {
        fireEvent.submit(form2)
      })
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', session2)
      })
      await act(async () => {
        loginDeferred2.resolve({
          data: { session: null, user: null },
          error: { message: 'Invalid login credentials' },
        })
      })

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })

      expect(screen.getByLabelText('비밀번호').value).toBe('')
      expect(screen.getByLabelText('비밀번호').type).toBe('password')
    })
  })

  describe('RV-C2BC3-04: 단일 AuthProvider 인스턴스 내 동기 Ref 갱신 직접 관측 보완', () => {
    it('RG-11: 동일 AuthProvider 인스턴스에서 React 상태 반영 이전 동기 Ref 갱신 시점에 4종 유휴 버튼 클릭이 모두 0건 차단되고 복구 후 정상 시작된다', async () => {
      const routeCases = [
        {
          key: 'security',
          menuLabel: '보안 시험 (HEAD)',
          getTargetBtn: () =>
            screen.getByRole('button', { name: 'API 연결 시험 실행' }),
          getCount: (ctrl) => ctrl.getPendingHeadRequests().length,
          recoveryDelta: 3,
        },
        {
          key: 'customers',
          menuLabel: '고객 상세 조회',
          getTargetBtn: () =>
            within(getDetailWrapper('customers')).getByRole('button', {
              name: '데이터 조회',
            }),
          getCount: (ctrl) =>
            ctrl.getPendingSelectRequests('customers_practice').length,
          recoveryDelta: 1,
        },
        {
          key: 'products',
          menuLabel: '상품 상세 조회',
          getTargetBtn: () =>
            within(getDetailWrapper('products')).getByRole('button', {
              name: '데이터 조회',
            }),
          getCount: (ctrl) =>
            ctrl.getPendingSelectRequests('products_practice').length,
          recoveryDelta: 1,
        },
        {
          key: 'orders',
          menuLabel: '주문 상세 조회',
          getTargetBtn: () =>
            within(getDetailWrapper('orders')).getByRole('button', {
              name: '데이터 조회',
            }),
          getCount: (ctrl) =>
            ctrl.getPendingSelectRequests('orders_practice').length,
          recoveryDelta: 1,
        },
      ]

      for (const routeCase of routeCases) {
        cleanup()
        const controller = getController()
        controller.reset()
        window.history.replaceState(null, '', '/')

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
          `mock-token-rg11-a-${routeCase.key}`,
        )
        const sessionB = createMockSession(
          MOCK_USERS.unauthorized,
          `mock-token-rg11-b-${routeCase.key}`,
        )
        const loginDeferredA = createDeferred()
        controller.setSignInHandler(() => loginDeferredA.promise)

        const form = fillLoginForm(
          MOCK_USERS.authorized.email,
          MOCK_DUMMY_PW_OLD,
        )
        await act(async () => {
          fireEvent.submit(form)
        })
        await act(async () => {
          controller.emitAuthEvent('SIGNED_IN', sessionB)
        })

        navigateToMenu(routeCase.menuLabel)

        const targetBtn = routeCase.getTargetBtn()
        const versionBefore = sharedAuth.getCurrentSessionVersion()
        const countBefore = routeCase.getCount(controller)

        // 클릭 전 사전 상태 확인: 유휴·DOM 연결·활성·React 불확실 false·동기 Ref false
        expect(countBefore).toBe(0)
        expect(targetBtn.isConnected).toBe(true)
        expect(targetBtn.disabled).toBe(false)
        expect(sharedAuth.isSessionUncertain).toBe(false)
        expect(sharedAuth.isSessionUncertainNow()).toBe(false)

        const reconcileDeferred = createDeferred()
        controller.setGetSessionHandler(() => reconcileDeferred.promise)

        let syncUncertainAtClick = false
        let stateUncertainAtClick = true
        let versionAtClick = -1

        await act(async () => {
          loginDeferredA.resolve({
            data: { session: sessionA, user: sessionA.user },
            error: null,
          })
          await Promise.resolve()

          // 동일 AuthProvider 인스턴스에서 동기 Ref 갱신 완료 & React State 미반영 시점 직접 확인
          syncUncertainAtClick = sharedAuth.isSessionUncertainNow()
          stateUncertainAtClick = sharedAuth.isSessionUncertain
          versionAtClick = sharedAuth.getCurrentSessionVersion()

          expect(targetBtn.isConnected).toBe(true)
          expect(targetBtn.disabled).toBe(false)
          targetBtn.click()
        })

        expect(syncUncertainAtClick).toBe(true)
        expect(stateUncertainAtClick).toBe(false)
        expect(versionAtClick).toBeGreaterThan(versionBefore)
        expect(sharedAuth.isSessionUncertain).toBe(true)
        expect(routeCase.getCount(controller)).toBe(countBefore)

        // 복구 대조군: SDK=B 일치 확인 후 동일 경로 버튼으로 실제 요청 시작 확인
        await act(async () => {
          reconcileDeferred.resolve({
            data: { session: sessionB },
            error: null,
          })
        })
        expect(sharedAuth.isSessionUncertain).toBe(false)
        expect(sharedAuth.isSessionUncertainNow()).toBe(false)

        const recoveredBtn = routeCase.getTargetBtn()
        expect(recoveredBtn.disabled).toBe(false)
        fireEvent.click(recoveredBtn)
        expect(routeCase.getCount(controller)).toBe(
          countBefore + routeCase.recoveryDelta,
        )
      }
    })
  })

  describe('RV-C2BC3-05: /orders 페이지 유지 상태(라우트 언마운트 배제) 이전 주문 미노출 직접 검증', () => {
    it('RG-12: STALE_LOGIN_DURING_LOGOUT 전 구간에서 /orders 페이지를 이탈하지 않은 채 1차 재확인 실패 및 2차 재확인 일치 후에도 이전 주문·집계가 재노출되지 않는다', async () => {
      const { controller } = await renderAnonymousApp()
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-rg12-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-rg12-b',
      )
      const loginDeferredA = createDeferred()
      controller.setSignInHandler(() => loginDeferredA.promise)

      const form = fillLoginForm(MOCK_USERS.authorized.email, MOCK_DUMMY_PW_OLD)
      await act(async () => {
        fireEvent.submit(form)
      })
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })

      // 1. /orders 페이지로 이동해 실제 주문 및 집계 데이터 로드
      navigateToMenu('주문 상세 조회')
      expect(window.location.hash).toBe('#/orders')
      fireEvent.click(
        within(getDetailWrapper('orders')).getByRole('button', {
          name: '데이터 조회',
        }),
      )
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

      // 2. /orders 페이지를 유지한 채 로그아웃 시작 → 구 로그인 A 성공 → signOut 실패
      const signOutDeferred = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred.promise)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })
      expect(window.location.hash).toBe('#/orders')
      expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
      expect(screen.queryByText('320,000원')).toBeNull()
      expect(screen.queryByText('전체 주문 건수')).toBeNull()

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

      // 3. 여전히 /orders 유지 상태에서 1차 명시 재확인 오류 → 2차 명시 재확인(sessionB 일치) 수행
      expect(window.location.hash).toBe('#/orders')
      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
      expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()

      controller.setGetSessionHandler(async () => {
        throw new Error('Mock transient getSession error')
      })
      await act(async () => {
        fireEvent.click(
          screen.getByRole('button', { name: '세션 상태 다시 확인' }),
        )
      })
      expect(window.location.hash).toBe('#/orders')
      expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
      expect(screen.queryByText('320,000원')).toBeNull()
      expect(screen.queryByText('전체 주문 건수')).toBeNull()

      controller.setGetSessionHandler(async () => ({
        data: { session: sessionB },
        error: null,
      }))
      await act(async () => {
        fireEvent.click(
          screen.getByRole('button', { name: '세션 상태 다시 확인' }),
        )
      })

      // 2차 재확인 일치에도 오염 위험 보호 유지 + /orders 유지 상태에서 이전 주문 미노출 및 버튼 부재 확인
      expect(window.location.hash).toBe('#/orders')
      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
      expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
      expect(screen.queryByText('320,000원')).toBeNull()
      expect(screen.queryByText('전체 주문 건수')).toBeNull()
      expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()
      expect(controller.getPendingSelectRequests('orders_practice')).toHaveLength(
        1,
      )
    })
  })
})
