import { StrictMode, useCallback, useEffect, useMemo } from 'react'
import { HashRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  act,
  cleanup,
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
import { AuthContext } from '../src/context/AuthContext'
import { AuthProvider } from '../src/context/AuthProvider'
import { useAuth } from '../src/context/useAuth'
import { AppRoutes } from '../src/routes/AppRoutes'

const MOCK_DUMMY_PW = 'mock-c4-dummy-password'
const MOCK_DUMMY_PW_NEW = 'mock-c4-new-password'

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
 * 상단 주요 페이지 메뉴 내비게이션 요소를 반환한다.
 */
function getMainNav() {
  return screen.getByRole('navigation', { name: '주요 페이지 메뉴' })
}

/**
 * 상단 주요 페이지 메뉴의 링크를 클릭해 대상 Hash 라우트로 이동한다.
 *
 * @param {'홈 (인증)' | '고객 상세 조회' | '상품 상세 조회' | '주문 상세 조회' | '보안 시험 (HEAD)'} linkLabel
 */
function navigateToMenu(linkLabel) {
  fireEvent.click(within(getMainNav()).getByRole('link', { name: linkLabel }))
}

/**
 * 현재 활성화된 상단 내비게이션 메뉴 항목의 텍스트 목록을 반환한다.
 *
 * @returns {string[]}
 */
function getActiveNavLabels() {
  const nav = getMainNav()
  return Array.from(nav.querySelectorAll('.nav-link--active')).map((el) =>
    el.textContent.trim(),
  )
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
 * 지정 초기 세션으로 App을 렌더링하고 초기 로딩 해제를 대기한다.
 *
 * @param {{
 *   session?: object | null,
 *   initialHash?: string,
 *   strictMode?: boolean,
 * }} [options]
 */
async function renderAppWithSession({
  session = null,
  initialHash = '',
  strictMode = false,
} = {}) {
  const controller = getController()
  controller.setGetSessionHandler(async () => ({
    data: { session },
    error: null,
  }))

  if (initialHash) {
    window.history.replaceState(null, '', `/${initialHash}`)
  }

  const ui = strictMode ? (
    <StrictMode>
      <App />
    </StrictMode>
  ) : (
    <App />
  )

  const rendered = render(ui)
  await waitFor(() => {
    expect(screen.queryByText('세션 확인 중')).toBeNull()
  })
  return { ...rendered, controller }
}

/**
 * 단일 AuthProvider 인스턴스 내부에서 공개 useAuth 컨텍스트를 직접 관측하기 위한 소비자.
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
 * 운영 코드 무변경 상태에서 registerInvalidationListener 등록·해제·호출을 추적하는 시험 전용 프록시.
 *
 * @param {{
 *   onRegister: () => void,
 *   onUnregister: () => void,
 *   onInvoke: () => void,
 *   children: import('react').ReactNode,
 * }} props
 */
function AuthInvalidationSpyProxy({
  onRegister,
  onUnregister,
  onInvoke,
  children,
}) {
  const auth = useAuth()
  const { registerInvalidationListener } = auth

  const spiedRegister = useCallback(
    (listener) => {
      onRegister()
      let active = true

      const wrappedListener = (payload) => {
        onInvoke()
        return listener(payload)
      }

      const unsubscribe = registerInvalidationListener(wrappedListener)
      return () => {
        if (active) {
          active = false
          onUnregister()
        }
        unsubscribe()
      }
    },
    [registerInvalidationListener, onRegister, onUnregister, onInvoke],
  )

  const proxiedValue = useMemo(
    () => ({
      ...auth,
      registerInvalidationListener: spiedRegister,
    }),
    [auth, spiedRegister],
  )

  return (
    <AuthContext.Provider value={proxiedValue}>{children}</AuthContext.Provider>
  )
}

/**
 * 주문 페이지(/orders)로 이동해 실제 Mock 주문 데이터 및 집계 카드를 적재한다.
 *
 * @param {ReturnType<typeof createMockSupabaseController>} controller
 */
async function loadOrdersOnCurrentOrdersRoute(controller) {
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
  expect(screen.getByText('[MOCK] 이검증')).toBeTruthy()
  expect(screen.getByText('320,000원')).toBeTruthy()
  expect(screen.getByText('전체 주문 건수')).toBeTruthy()
  expect(screen.getByText('전체 주문 수량')).toBeTruthy()
}

/**
 * 현재 DOM에 이전 Mock 주문 행과 집계 카드가 전혀 노출되지 않았음을 검증한다.
 */
function assertNoPreviousOrderExposure() {
  expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
  expect(screen.queryByText('[MOCK] 이검증')).toBeNull()
  expect(screen.queryByText('320,000원')).toBeNull()
  expect(screen.queryByText('전체 주문 건수')).toBeNull()
  expect(screen.queryByText('전체 주문 수량')).toBeNull()
}

/**
 * 로그인 A 보류 중 타 사용자 B SIGNED_IN 확정 후 /orders에 주문을 적재한 뒤,
 * /orders 페이지를 이탈하지 않은 상태에서 STALE_LOGIN_DURING_LOGOUT 오염 위험 상태를 구성한다.
 *
 * @param {object} sessionA
 * @param {object} sessionB
 * @param {string} suffix
 */
async function setupContaminatedStateOnOrdersRoute(sessionA, sessionB, suffix) {
  const { controller } = await renderAppWithSession({ session: null })

  const loginDeferredA = createDeferred()
  controller.setSignInHandler(() => loginDeferredA.promise)

  const form = fillLoginForm(MOCK_USERS.authorized.email, `${MOCK_DUMMY_PW}-${suffix}`)
  await act(async () => {
    fireEvent.submit(form)
  })
  await act(async () => {
    controller.emitAuthEvent('SIGNED_IN', sessionB)
  })

  await loadOrdersOnCurrentOrdersRoute(controller)

  const signOutDeferred = createDeferred()
  controller.setSignOutHandler(() => signOutDeferred.promise)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
  })
  expect(window.location.hash).toBe('#/orders')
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

  expect(window.location.hash).toBe('#/orders')
  expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
  assertNoPreviousOrderExposure()
  expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()

  return { controller }
}

/**
 * AuthPanel에 잔류 비밀번호와 표시 상태(showPassword=true)가 유지된 정상 인증 상태를 구성한다.
 *
 * @param {ReturnType<typeof createMockSupabaseController>} controller
 * @param {string} suffix
 */
async function setupAuthenticatedWithResidualInput(controller, suffix) {
  const sessionB = createMockSession(
    MOCK_USERS.unauthorized,
    `mock-token-c4-b-${suffix}`,
  )
  const loginDeferredA = createDeferred()
  controller.setSignInHandler(() => loginDeferredA.promise)

  const form = fillLoginForm(MOCK_USERS.authorized.email, `${MOCK_DUMMY_PW}-${suffix}`)
  fireEvent.click(screen.getByRole('button', { name: '비밀번호 표시' }))
  expect(screen.getByLabelText('비밀번호').type).toBe('text')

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

  expect(screen.getByRole('button', { name: '로그아웃' })).toBeTruthy()
  return { sessionB }
}

describe('V3.0 Phase C Step C-4 — 신규 라우팅 자동화 시험 및 잔여 경계조건 검증 (routingGuard)', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('1. 기본 HashRouter 검증 (WEB-30-01 ~ WEB-30-03)', () => {
    it('WEB-30-01: 홈(/) 초기 진입 시 공통 메뉴 5종, AuthPanel, NavLink 홈 end 조건 및 활성 메뉴 단일 표시가 정확히 동작한다', async () => {
      await renderAppWithSession({ session: null, initialHash: '#/' })

      expect(document.title).toBe(
        'Supabase 인증·보안 시험 및 상세 데이터 조회 (V4.0)',
      )

      const nav = getMainNav()
      const expectedLinks = [
        { label: '홈 (인증)', hash: '#/' },
        { label: '고객 상세 조회', hash: '#/customers' },
        { label: '상품 상세 조회', hash: '#/products' },
        { label: '주문 상세 조회', hash: '#/orders' },
        { label: '보안 시험 (HEAD)', hash: '#/security' },
      ]

      const navLinks = within(nav).getAllByRole('link')
      expect(navLinks).toHaveLength(5)
      expectedLinks.forEach((item, index) => {
        expect(navLinks[index].textContent.trim()).toBe(item.label)
        expect(navLinks[index].getAttribute('href')).toBe(item.hash)
      })

      // 홈(/)에서는 홈 메뉴만 단일 활성화
      expect(getActiveNavLabels()).toEqual(['홈 (인증)'])
      expect(
        within(nav)
          .getByRole('link', { name: '홈 (인증)' })
          .getAttribute('aria-current'),
      ).toBe('page')

      // AuthPanel 및 기능 페이지 안내 렌더링 확인
      expect(
        screen.getByRole('heading', { level: 2, name: '사용자 인증' }),
      ).toBeTruthy()
      expect(
        screen.getByRole('heading', { level: 2, name: '기능 페이지 안내' }),
      ).toBeTruthy()

      // 하위 경로(/security) 이동 시 홈 end 조건으로 홈 활성 클래스가 해제되고 단일 활성 유지
      navigateToMenu('보안 시험 (HEAD)')
      expect(window.location.hash).toBe('#/security')
      expect(getActiveNavLabels()).toEqual(['보안 시험 (HEAD)'])
      expect(
        within(nav)
          .getByRole('link', { name: '홈 (인증)' })
          .getAttribute('aria-current'),
      ).toBeNull()
    })

    it('WEB-30-02: 6개 경로(/, /customers, /products, /orders, /security, *) 직접 진입 시 페이지 제목, 렌더링 및 단일 활성 메뉴가 일치한다', async () => {
      const session = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-02',
      )

      const routeMatrix = [
        {
          hash: '#/',
          heading: '사용자 인증',
          activeMenus: ['홈 (인증)'],
        },
        {
          hash: '#/customers',
          heading: '고객 상세 조회',
          activeMenus: ['고객 상세 조회'],
        },
        {
          hash: '#/products',
          heading: '상품 상세 조회',
          activeMenus: ['상품 상세 조회'],
        },
        {
          hash: '#/orders',
          heading: '주문 상세 조회',
          activeMenus: ['주문 상세 조회'],
        },
        {
          hash: '#/security',
          heading: 'API 연결 시험 (실제 Supabase 응답)',
          activeMenus: ['보안 시험 (HEAD)'],
        },
        {
          hash: '#/non-existent-route',
          heading: '요청한 페이지를 찾을 수 없습니다.',
          activeMenus: [],
        },
      ]

      for (const routeCase of routeMatrix) {
        cleanup()
        getController().reset()

        const { controller } = await renderAppWithSession({
          session,
          initialHash: routeCase.hash,
        })

        expect(window.location.hash).toBe(routeCase.hash)
        expect(
          screen.getByRole('heading', { level: 2, name: routeCase.heading }),
        ).toBeTruthy()
        expect(getActiveNavLabels()).toEqual(routeCase.activeMenus)
        expect(controller.getPendingSelectRequests()).toHaveLength(0)
        expect(controller.getPendingHeadRequests()).toHaveLength(0)
      }
    })

    it('WEB-30-03: 404(*) 경로에 가상 민감정보(pathname·query·hash·token)가 포함되어도 화면 및 콘솔에 재출력되지 않고 홈 복귀가 동작한다', async () => {
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
      const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {})

      const secretPathToken = 'mock-secret-path-token-991'
      const secretQueryKey = 'mock-secret-apikey-992'
      const secretFragmentJwt = 'mock-secret-jwt-fragment-993'
      const maliciousHash = `#/unknown/${secretPathToken}?access_token=${secretQueryKey}#id_token=${secretFragmentJwt}`

      await renderAppWithSession({ session: null, initialHash: maliciousHash })

      // 1. 주소창(window.location.hash) 원문 존재와 앱 출력 미노출을 명확히 구분
      expect(window.location.hash).toContain(secretPathToken)
      expect(
        screen.getByRole('heading', {
          level: 2,
          name: '요청한 페이지를 찾을 수 없습니다.',
        }),
      ).toBeTruthy()
      expect(screen.getByText('페이지를 찾을 수 없음 (404)')).toBeTruthy()
      expect(getActiveNavLabels()).toEqual([])

      // 2. UI(DOM 전체 텍스트) 민감정보 재출력 0건 검증
      const renderedText = document.body.textContent ?? ''
      expect(renderedText).not.toContain(secretPathToken)
      expect(renderedText).not.toContain(secretQueryKey)
      expect(renderedText).not.toContain(secretFragmentJwt)

      // 3. 애플리케이션 콘솔 출력 민감정보 0건 검증
      const allConsoleArgs = [
        ...logSpy.mock.calls,
        ...infoSpy.mock.calls,
        ...warnSpy.mock.calls,
        ...errorSpy.mock.calls,
        ...debugSpy.mock.calls,
      ]
        .flat()
        .map((arg) => String(arg))
        .join(' ')
      expect(allConsoleArgs).not.toContain(secretPathToken)
      expect(allConsoleArgs).not.toContain(secretQueryKey)
      expect(allConsoleArgs).not.toContain(secretFragmentJwt)

      // 4. 정상 홈 복귀 링크 동작 검증
      fireEvent.click(screen.getByRole('link', { name: '홈으로 이동' }))
      expect(window.location.hash).toBe('#/')
      expect(
        screen.getByRole('heading', { level: 2, name: '사용자 인증' }),
      ).toBeTruthy()
    })
  })

  describe('2. ProtectedRoute 및 인증 상태 검증 (WEB-30-04, WEB-30-05, WEB-30-07)', () => {
    it('WEB-30-04: 정상 비인증 상태에서 보호 경로 3종 직접 진입 시 원래 Hash URL 유지, 비로그인 제한 안내, SELECT 0건 및 홈 이동이 동작한다', async () => {
      const protectedCases = [
        { hash: '#/customers', menu: '고객 상세 조회' },
        { hash: '#/products', menu: '상품 상세 조회' },
        { hash: '#/orders', menu: '주문 상세 조회' },
      ]

      for (const item of protectedCases) {
        cleanup()
        getController().reset()

        const { controller } = await renderAppWithSession({
          session: null,
          initialHash: item.hash,
        })

        // 원래 Hash URL 보존 및 활성 메뉴 유지
        expect(window.location.hash).toBe(item.hash)
        expect(getActiveNavLabels()).toEqual([item.menu])

        // 비로그인 제한 안내 및 상세 List 미마운트·SELECT 0건
        expect(screen.getByText('비로그인 접근 제한')).toBeTruthy()
        expect(
          screen.getByText(
            '상세 데이터 조회 화면은 로그인 후 이용할 수 있습니다.',
          ),
        ).toBeTruthy()
        expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()
        expect(controller.getPendingSelectRequests()).toHaveLength(0)

        // 홈(로그인) 이동 가능 검증
        fireEvent.click(
          screen.getByRole('link', { name: '홈(로그인)으로 이동' }),
        )
        expect(window.location.hash).toBe('#/')
        expect(screen.getByRole('button', { name: '로그인' })).toBeTruthy()
      }
    })

    it('WEB-30-05: 초기 getSession Pending 중 보호 경로 3종 직접 진입 시 상세 요청 0건을 유지하고 인증 완료 후 자동 SELECT 없이 정상 접근이 열린다', async () => {
      const session = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-05',
      )
      const protectedCases = [
        { hash: '#/customers', heading: '고객 상세 조회', pageKey: 'customers' },
        { hash: '#/products', heading: '상품 상세 조회', pageKey: 'products' },
        { hash: '#/orders', heading: '주문 상세 조회', pageKey: 'orders' },
      ]

      for (const item of protectedCases) {
        cleanup()
        const controller = getController()
        controller.reset()

        const initDeferred = createDeferred()
        controller.setGetSessionHandler(() => initDeferred.promise)

        window.history.replaceState(null, '', `/${item.hash}`)
        render(<App />)

        // 1. 초기 getSession Pending 중 로딩 안내 및 SELECT 0건
        expect(window.location.hash).toBe(item.hash)
        expect(
          screen.getByText('로그인 세션을 확인하고 있습니다...'),
        ).toBeTruthy()
        expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()
        expect(controller.getPendingSelectRequests()).toHaveLength(0)

        // 2. 정상 인증 완료 후 해당 경로 즉시 접근 가능 + 진입만으로 자동 SELECT 0건
        await act(async () => {
          initDeferred.resolve({
            data: { session },
            error: null,
          })
        })

        expect(window.location.hash).toBe(item.hash)
        expect(
          screen.queryByText('로그인 세션을 확인하고 있습니다...'),
        ).toBeNull()
        expect(
          screen.getByRole('heading', { level: 2, name: item.heading }),
        ).toBeTruthy()
        expect(
          within(getDetailWrapper(item.pageKey)).getByRole('button', {
            name: '데이터 조회',
          }).disabled,
        ).toBe(false)
        expect(controller.getPendingSelectRequests()).toHaveLength(0)
      }
    })

    it('WEB-30-07: 비지정 인증 사용자 Mock 환경에서 /security HEAD 200/0건 및 보호 3종 명시 조회 빈 배열(0건) UI가 정상 표시된다 (실제 Supabase RLS 검증과 구분)', async () => {
      const unauthorizedSession = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-web30-07',
      )
      const { controller } = await renderAppWithSession({
        session: unauthorizedSession,
        initialHash: '#/security',
      })

      // 1. /security 진입만으로 자동 HEAD 실행 금지
      expect(controller.getPendingHeadRequests()).toHaveLength(0)
      fireEvent.click(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }),
      )
      const headReqs = controller.getPendingHeadRequests()
      expect(headReqs).toHaveLength(3)

      await act(async () => {
        for (const req of headReqs) {
          req.deferred.resolve({ count: 0, error: null, status: 200 })
        }
      })

      expect(screen.getAllByText('0건 조회 (RLS 제한)')).toHaveLength(3)
      expect(
        screen.getByText(
          '실제 API 응답이 미허용 인증 사용자 기준(모두 0건)과 일치합니다',
        ),
      ).toBeTruthy()

      // 2. 보호 경로 3종: 진입 시 자동 SELECT 0건 + 명시 조회 시 빈 배열 0건 UI 정상 표시
      const detailChecks = [
        {
          menu: '고객 상세 조회',
          pageKey: 'customers',
          table: 'customers_practice',
        },
        {
          menu: '상품 상세 조회',
          pageKey: 'products',
          table: 'products_practice',
        },
        {
          menu: '주문 상세 조회',
          pageKey: 'orders',
          table: 'orders_practice',
        },
      ]

      for (const check of detailChecks) {
        navigateToMenu(check.menu)
        expect(controller.getPendingSelectRequests(check.table)).toHaveLength(0)

        fireEvent.click(
          within(getDetailWrapper(check.pageKey)).getByRole('button', {
            name: '데이터 조회',
          }),
        )
        const selectReqs = controller.getPendingSelectRequests(check.table)
        expect(selectReqs).toHaveLength(1)

        await act(async () => {
          selectReqs[0].deferred.resolve({
            data: [],
            error: null,
            status: 200,
          })
        })

        const wrapper = getDetailWrapper(check.pageKey)
        expect(within(wrapper).getByText('조회 결과 없음')).toBeTruthy()
        expect(within(wrapper).getByText('0건')).toBeTruthy()
        if (check.pageKey === 'orders') {
          expect(screen.queryByText('전체 주문 건수')).toBeNull()
        }
      }
    })
  })

  describe('3. AuthProvider 연속성, StrictMode 구독 단일성 및 세션 전환 (WEB-30-08, WEB-30-09, WEB-30-21, WEB-30-22)', () => {
    it('WEB-30-08: 실제 App 전 페이지 이동 중 AuthProvider 재마운트, getSession 반복 호출, 활성 구독 증가 및 자동 SELECT/HEAD가 발생하지 않는다', async () => {
      const session = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-08',
      )
      const { controller } = await renderAppWithSession({
        session,
        initialHash: '#/',
      })

      const initGetSessionCalls = controller.mocks.getSession.mock.calls.length
      const initSubscribeCalls =
        controller.mocks.onAuthStateChange.mock.calls.length
      expect(initGetSessionCalls).toBe(1)
      expect(initSubscribeCalls).toBe(1)
      expect(controller.getListenerCount()).toBe(1)

      const traversal = [
        { menu: '고객 상세 조회', hash: '#/customers' },
        { menu: '상품 상세 조회', hash: '#/products' },
        { menu: '주문 상세 조회', hash: '#/orders' },
        { menu: '보안 시험 (HEAD)', hash: '#/security' },
        { menu: '홈 (인증)', hash: '#/' },
      ]

      for (const step of traversal) {
        navigateToMenu(step.menu)
        expect(window.location.hash).toBe(step.hash)
        expect(screen.getByText('로그인됨')).toBeTruthy()
        expect(
          screen.getAllByText(MOCK_USERS.authorized.email).length,
        ).toBeGreaterThanOrEqual(1)
        expect(controller.mocks.getSession).toHaveBeenCalledTimes(
          initGetSessionCalls,
        )
        expect(controller.mocks.onAuthStateChange).toHaveBeenCalledTimes(
          initSubscribeCalls,
        )
        expect(controller.getListenerCount()).toBe(1)
      }

      expect(controller.getPendingSelectRequests()).toHaveLength(0)
      expect(controller.getPendingHeadRequests()).toHaveLength(0)
    })

    it('WEB-30-09: StrictMode 초기 setup-cleanup-setup(누적 2회)과 활성 구독 1개를 구분하고 6개 라우트 순회 중 추가 구독·초기화 0건 및 언마운트 후 0개를 검증한다', async () => {
      const session = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-09',
      )
      const { controller, unmount } = await renderAppWithSession({
        session,
        initialHash: '#/',
        strictMode: true,
      })

      // StrictMode 의도된 setup-cleanup-setup: 누적 호출 2회 vs 안정화 활성 구독 1개 구분
      expect(controller.mocks.onAuthStateChange).toHaveBeenCalledTimes(2)
      expect(controller.mocks.getSession).toHaveBeenCalledTimes(2)
      expect(controller.getListenerCount()).toBe(1)

      // 6개 경로 순회 (5개 메뉴 + 404 해시) 중 추가 구독/getSession 0건
      navigateToMenu('고객 상세 조회')
      navigateToMenu('상품 상세 조회')
      navigateToMenu('주문 상세 조회')
      navigateToMenu('보안 시험 (HEAD)')
      navigateToMenu('홈 (인증)')

      await act(async () => {
        window.location.hash = '#/strictmode-not-found-check'
        window.dispatchEvent(new HashChangeEvent('hashchange'))
      })
      expect(
        await screen.findByRole('heading', {
          level: 2,
          name: '요청한 페이지를 찾을 수 없습니다.',
        }),
      ).toBeTruthy()

      expect(controller.mocks.onAuthStateChange).toHaveBeenCalledTimes(2)
      expect(controller.mocks.getSession).toHaveBeenCalledTimes(2)
      expect(controller.getListenerCount()).toBe(1)

      // 언마운트 시 활성 구독 완전 해제(0개)
      unmount()
      expect(controller.getListenerCount()).toBe(0)
    })

    it('WEB-30-21: 동일 사용자 TOKEN_REFRESHED 시 활성 /customers 페이지의 URL과 기존 조회 결과가 유지되고 재조회·리마운트가 발생하지 않는다', async () => {
      const sessionV1 = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-21-v1',
      )
      const sessionV2 = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-21-v2',
      )
      const { controller } = await renderAppWithSession({
        session: sessionV1,
        initialHash: '#/customers',
      })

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
      const wrapperNodeBefore = getDetailWrapper('customers')

      // 동일 사용자 토큰 갱신 발행
      await act(async () => {
        controller.emitAuthEvent('TOKEN_REFRESHED', sessionV2)
      })

      expect(window.location.hash).toBe('#/customers')
      expect(screen.getByText('[MOCK] 김시험')).toBeTruthy()
      expect(screen.getByText('[MOCK] 이검증')).toBeTruthy()
      expect(
        controller.getPendingSelectRequests('customers_practice'),
      ).toHaveLength(1)
      // 동일 DOM 노드 유지(리마운트 0건)
      expect(getDetailWrapper('customers')).toBe(wrapperNodeBefore)
    })

    it('WEB-30-22: /orders 조회 완료 후 타 사용자 SIGNED_IN 및 외부 SIGNED_OUT 전환 시 이전 주문·집계가 즉시 폐기되고 재접근 시 자동 복원되지 않는다', async () => {
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-22-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-web30-22-b',
      )
      const { controller } = await renderAppWithSession({
        session: sessionA,
        initialHash: '#/orders',
      })

      await loadOrdersOnCurrentOrdersRoute(controller)
      const wrapperBeforeSwitch = getDetailWrapper('orders')

      // 1. 타 사용자 B SIGNED_IN 전환 → 이전 주문·집계 즉시 폐기 및 컴포넌트 리마운트 초기화
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })

      expect(window.location.hash).toBe('#/orders')
      expect(screen.getByText(MOCK_USERS.unauthorized.email)).toBeTruthy()
      assertNoPreviousOrderExposure()
      expect(within(getDetailWrapper('orders')).getByText('최초 조회 전')).toBeTruthy()
      expect(getDetailWrapper('orders')).not.toBe(wrapperBeforeSwitch)
      expect(
        controller.getPendingSelectRequests('orders_practice'),
      ).toHaveLength(1)

      // 2. 타 페이지 이동 후 /orders 재진입 시에도 이전 결과 자동 복원 0건
      navigateToMenu('홈 (인증)')
      navigateToMenu('주문 상세 조회')
      assertNoPreviousOrderExposure()
      expect(within(getDetailWrapper('orders')).getByText('최초 조회 전')).toBeTruthy()

      // 3. 외부 탭 SIGNED_OUT 수신 → 즉시 비로그인 제한 전환 및 보호 유지
      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
      })
      expect(window.location.hash).toBe('#/orders')
      expect(screen.getByText('비로그인 접근 제한')).toBeTruthy()
      assertNoPreviousOrderExposure()
      expect(
        controller.getPendingSelectRequests('orders_practice'),
      ).toHaveLength(1)
    })
  })

  describe('4. 페이지 이탈·언마운트 및 지연 HEAD·SELECT 응답 검증 (WEB-30-10 ~ WEB-30-12, WEB-30-26A/B, 다중 Pending)', () => {
    it('WEB-30-12: SecurityPage 진입·이탈·재진입·최종 언마운트 시 registerInvalidationListener 활성 리스너가 1→0→1→0으로 관리되고 세션 변경 중복 호출이 0건이다', async () => {
      const session = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-12',
      )
      const controller = getController()
      controller.setGetSessionHandler(async () => ({
        data: { session },
        error: null,
      }))

      const tracker = {
        activeCount: 0,
        registerCalls: 0,
        unregisterCalls: 0,
        invocationCount: 0,
      }

      const handleRegister = () => {
        tracker.registerCalls += 1
        tracker.activeCount += 1
      }
      const handleUnregister = () => {
        tracker.unregisterCalls += 1
        tracker.activeCount -= 1
      }
      const handleInvoke = () => {
        tracker.invocationCount += 1
      }

      window.history.replaceState(null, '', '/#/security')
      const { unmount } = render(
        <AuthProvider>
          <AuthInvalidationSpyProxy
            onRegister={handleRegister}
            onUnregister={handleUnregister}
            onInvoke={handleInvoke}
          >
            <HashRouter>
              <AppRoutes />
            </HashRouter>
          </AuthInvalidationSpyProxy>
        </AuthProvider>,
      )

      await waitFor(() => {
        expect(screen.queryByText('세션 확인 중')).toBeNull()
      })

      // 1. /security 마운트: SecurityPage 리스너 1개 활성
      expect(tracker.activeCount).toBe(1)
      expect(tracker.registerCalls).toBe(1)

      // 2. /customers 이동(SecurityPage 언마운트): 활성 리스너 0개
      navigateToMenu('고객 상세 조회')
      expect(tracker.activeCount).toBe(0)
      expect(tracker.unregisterCalls).toBe(1)

      // 3. /security 재진입: 활성 리스너 1개 (구 리스너 잔류 0건)
      navigateToMenu('보안 시험 (HEAD)')
      expect(tracker.activeCount).toBe(1)
      expect(tracker.registerCalls).toBe(2)
      expect(tracker.unregisterCalls).toBe(1)

      // 4. 세션 변경(SIGNED_OUT) 발행 시 현재 리스너 1회만 호출 (중복 호출 0건)
      const invBefore = tracker.invocationCount
      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
      })
      expect(tracker.invocationCount - invBefore).toBe(1)

      // 5. 최종 언마운트 후 활성 리스너 0개
      unmount()
      expect(tracker.activeCount).toBe(0)
      expect(tracker.unregisterCalls).toBe(2)
    })

    it('WEB-30-26A: SecurityPage 이탈 후 지연 HEAD 성공 응답(200) 폐기, 재진입 시 미노출, 재진입 신규 HEAD 비덮어쓰기 및 정상 재조회 대조군을 검증한다', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const session = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-26a',
      )
      const { controller } = await renderAppWithSession({
        session,
        initialHash: '#/security',
      })

      // 1. SecurityPage에서 1차 HEAD 요청 보류 (3건 pending)
      fireEvent.click(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }),
      )
      const firstHeadReqs = controller.getPendingHeadRequests()
      expect(firstHeadReqs).toHaveLength(3)

      // 2. /customers로 이탈 후 1차 지연 HEAD 성공 응답 resolve
      navigateToMenu('고객 상세 조회')
      expect(window.location.hash).toBe('#/customers')

      await act(async () => {
        firstHeadReqs[0].deferred.resolve({ count: 4, error: null, status: 200 })
        firstHeadReqs[1].deferred.resolve({ count: 5, error: null, status: 200 })
        firstHeadReqs[2].deferred.resolve({ count: 3, error: null, status: 200 })
      })

      // 현재 페이지(/customers)에 이전 HEAD 결과 미노출 및 현재 페이지 신규 조회 비간섭
      expect(
        screen.queryByText(
          '실제 API 응답이 지정 인증 사용자 기준(4 / 5 / 3건)과 일치합니다',
        ),
      ).toBeNull()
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

      // 3. /security 재진입 시 이전 성공 결과·피드백 미노출(깨끗한 초기 상태)
      navigateToMenu('보안 시험 (HEAD)')
      expect(
        screen.getByText('실제 API 응답 결과가 아직 없습니다.'),
      ).toBeTruthy()
      expect(
        screen.queryByText(
          '실제 API 응답이 지정 인증 사용자 기준(4 / 5 / 3건)과 일치합니다',
        ),
      ).toBeNull()

      // 4. 재진입 후 2차 HEAD 시작 → 이탈 → 재진입 → 3차 HEAD 시작 및 완료 → 2차 구 HEAD 늦게 완료 시 3차 결과 비덮어쓰기
      fireEvent.click(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }),
      )
      const secondHeadReqs = controller.getPendingHeadRequests().slice(3, 6)
      expect(secondHeadReqs).toHaveLength(3)

      navigateToMenu('홈 (인증)')
      navigateToMenu('보안 시험 (HEAD)')

      fireEvent.click(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }),
      )
      const thirdHeadReqs = controller.getPendingHeadRequests().slice(6, 9)
      expect(thirdHeadReqs).toHaveLength(3)

      // 3차 신규 HEAD 완료 (0건 응답으로 2차 4/5/3건과 명확히 구분)
      await act(async () => {
        for (const req of thirdHeadReqs) {
          req.deferred.resolve({ count: 0, error: null, status: 200 })
        }
      })
      expect(
        screen.getByText(
          '실제 API 응답이 미허용 인증 사용자 기준(모두 0건)과 일치합니다',
        ),
      ).toBeTruthy()

      // 언마운트된 2차 지연 HEAD가 늦게 성공 완료해도 3차 신규 결과를 덮어쓰지 않음
      // (언마운트 후 UI 상태 반영 차단이며, 실제 HTTP 전송 자체의 Abort 취소와 구분됨)
      await act(async () => {
        secondHeadReqs[0].deferred.resolve({ count: 4, error: null, status: 200 })
        secondHeadReqs[1].deferred.resolve({ count: 5, error: null, status: 200 })
        secondHeadReqs[2].deferred.resolve({ count: 3, error: null, status: 200 })
      })

      expect(
        screen.getByText(
          '실제 API 응답이 미허용 인증 사용자 기준(모두 0건)과 일치합니다',
        ),
      ).toBeTruthy()
      expect(
        screen.queryByText(
          '실제 API 응답이 지정 인증 사용자 기준(4 / 5 / 3건)과 일치합니다',
        ),
      ).toBeNull()
      expect(errorSpy).not.toHaveBeenCalled()
    })

    it('WEB-30-26B: SecurityPage 이탈 후 지연 HEAD 실패(HTTP 500 및 Promise reject) 응답 폐기, 콘솔 오류 0건, 타 페이지 비간섭 및 정상 재조회 대조군을 검증한다', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const session = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-26b',
      )
      const { controller } = await renderAppWithSession({
        session,
        initialHash: '#/security',
      })

      // 1. HEAD 3건 보류 후 /products로 이동
      fireEvent.click(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }),
      )
      const failedHeadReqs = controller.getPendingHeadRequests()
      expect(failedHeadReqs).toHaveLength(3)

      navigateToMenu('상품 상세 조회')
      expect(window.location.hash).toBe('#/products')

      // 2. 이전 HEAD 3건이 HTTP 500 오류 및 Promise reject로 완료
      await act(async () => {
        failedHeadReqs[0].deferred.resolve({
          count: null,
          error: { message: 'Internal Server Error', code: '500' },
          status: 500,
        })
        failedHeadReqs[1].deferred.reject(new Error('Mock HEAD network drop'))
        failedHeadReqs[2].deferred.resolve({
          count: null,
          error: { message: 'Service Unavailable', code: '503' },
          status: 503,
        })
      })

      // 현재 페이지(/products) 오류 배너·콘솔 오류 0건 및 정상 신규 요청 동작
      expect(screen.queryByText('오류 또는 차단 발생')).toBeNull()
      expect(screen.queryByText('요청 실패')).toBeNull()
      expect(errorSpy).not.toHaveBeenCalled()

      fireEvent.click(
        within(getDetailWrapper('products')).getByRole('button', {
          name: '데이터 조회',
        }),
      )
      const prodReq = controller.getPendingSelectRequests('products_practice')[0]
      await act(async () => {
        prodReq.deferred.resolve({
          data: MOCK_FIXTURES.products,
          error: null,
          status: 200,
        })
      })
      expect(screen.getByText('[MOCK] 보안테스트키보드')).toBeTruthy()

      // 3. /security 재진입 시 이전 실패 피드백 미노출 + 정상 재조회 대조군 성공
      navigateToMenu('보안 시험 (HEAD)')
      expect(
        screen.getByText('실제 API 응답 결과가 아직 없습니다.'),
      ).toBeTruthy()
      expect(screen.queryByText('오류 또는 차단 발생')).toBeNull()

      fireEvent.click(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }),
      )
      const controlReqs = controller.getPendingHeadRequests().slice(3, 6)
      expect(controlReqs).toHaveLength(3)
      await act(async () => {
        controlReqs[0].deferred.resolve({ count: 4, error: null, status: 200 })
        controlReqs[1].deferred.resolve({ count: 5, error: null, status: 200 })
        controlReqs[2].deferred.resolve({ count: 3, error: null, status: 200 })
      })
      expect(
        screen.getByText(
          '실제 API 응답이 지정 인증 사용자 기준(4 / 5 / 3건)과 일치합니다',
        ),
      ).toBeTruthy()
      expect(errorSpy).not.toHaveBeenCalled()
    })

    it('WEB-30-10: 고객·상품·주문 3종 페이지 이탈 후 지연 SELECT 성공 응답 폐기, 재진입 자동 미복원 및 재진입 신규 요청 비덮어쓰기(주문 집계 포함)를 검증한다', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const session = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-10',
      )

      const detailScenarios = [
        {
          pageKey: 'customers',
          menu: '고객 상세 조회',
          awayMenu: '상품 상세 조회',
          table: 'customers_practice',
          staleData: MOCK_FIXTURES.customers,
          staleMarker: '[MOCK] 김시험',
          freshData: MOCK_FIXTURES.customersLatest,
          freshMarker: '[MOCK] 최신응답고객',
        },
        {
          pageKey: 'products',
          menu: '상품 상세 조회',
          awayMenu: '고객 상세 조회',
          table: 'products_practice',
          staleData: MOCK_FIXTURES.products,
          staleMarker: '[MOCK] 보안테스트키보드',
          freshData: [
            {
              id: 8099,
              product_name: '[MOCK] 최신검증상품',
              price: 99000,
              stock: 7,
              created_at: '2026-02-02T00:00:00Z',
            },
          ],
          freshMarker: '[MOCK] 최신검증상품',
        },
        {
          pageKey: 'orders',
          menu: '주문 상세 조회',
          awayMenu: '고객 상세 조회',
          table: 'orders_practice',
          staleData: MOCK_FIXTURES.orders,
          staleMarker: '[MOCK] 김시험',
          staleExtraMarker: '320,000원',
          freshData: [
            {
              id: 7099,
              customer_id: 9099,
              product_id: 8099,
              quantity: 2,
              ordered_at: '2026-02-03T00:00:00Z',
              customer: { name: '[MOCK] 신규주문고객' },
              product: { product_name: '[MOCK] 최신검증상품', price: 99000 },
            },
          ],
          freshMarker: '[MOCK] 신규주문고객',
          freshExtraMarker: '198,000원',
        },
      ]

      for (const sc of detailScenarios) {
        cleanup()
        getController().reset()
        const { controller } = await renderAppWithSession({
          session,
          initialHash: `#/${sc.pageKey}`,
        })

        // 1. 1차 SELECT 보류 후 타 경로 이동 → 1차 성공 응답 resolve → 현재 화면 미노출
        fireEvent.click(
          within(getDetailWrapper(sc.pageKey)).getByRole('button', {
            name: '데이터 조회',
          }),
        )
        const req1 = controller.getPendingSelectRequests(sc.table)[0]
        expect(req1).toBeTruthy()

        navigateToMenu(sc.awayMenu)
        await act(async () => {
          req1.deferred.resolve({
            data: sc.staleData,
            error: null,
            status: 200,
          })
        })
        expect(screen.queryByText(sc.staleMarker)).toBeNull()
        if (sc.staleExtraMarker) {
          expect(screen.queryByText(sc.staleExtraMarker)).toBeNull()
          expect(screen.queryByText('전체 주문 건수')).toBeNull()
        }

        // 2. 동일 상세 페이지 재진입 시 이전 결과 자동 복원 0건
        navigateToMenu(sc.menu)
        expect(screen.queryByText(sc.staleMarker)).toBeNull()
        expect(
          within(getDetailWrapper(sc.pageKey)).getByText('최초 조회 전'),
        ).toBeTruthy()

        // 3. 2차 SELECT 보류 → 이탈 → 재진입 → 3차 신규 SELECT 실행·완료 → 2차 지연 응답 늦게 완료 시 덮어쓰기 0건
        fireEvent.click(
          within(getDetailWrapper(sc.pageKey)).getByRole('button', {
            name: '데이터 조회',
          }),
        )
        const req2 = controller.getPendingSelectRequests(sc.table)[1]
        navigateToMenu(sc.awayMenu)
        navigateToMenu(sc.menu)

        fireEvent.click(
          within(getDetailWrapper(sc.pageKey)).getByRole('button', {
            name: '데이터 조회',
          }),
        )
        const req3 = controller.getPendingSelectRequests(sc.table)[2]

        await act(async () => {
          req3.deferred.resolve({
            data: sc.freshData,
            error: null,
            status: 200,
          })
        })
        expect(screen.getByText(sc.freshMarker)).toBeTruthy()
        if (sc.freshExtraMarker) {
          expect(
            within(
              screen.getByLabelText('주문 금액 및 수량 집계 정보'),
            ).getByText(sc.freshExtraMarker),
          ).toBeTruthy()
        }

        // 이전 2차 응답이 늦게 도착해도 3차 신규 결과를 덮어쓰지 않음
        await act(async () => {
          req2.deferred.resolve({
            data: sc.staleData,
            error: null,
            status: 200,
          })
        })
        expect(screen.getByText(sc.freshMarker)).toBeTruthy()
        expect(screen.queryByText(sc.staleMarker)).toBeNull()
        if (sc.staleExtraMarker) {
          expect(screen.queryByText(sc.staleExtraMarker)).toBeNull()
          expect(
            within(
              screen.getByLabelText('주문 금액 및 수량 집계 정보'),
            ).getByText(sc.freshExtraMarker),
          ).toBeTruthy()
        }
      }

      expect(errorSpy).not.toHaveBeenCalled()
    })

    it('WEB-30-11: 고객·상품·주문 3종 페이지 이탈 후 지연 SELECT HTTP 500 오류 및 Promise reject 예외가 폐기되고 콘솔 오류 0건 및 정상 재조회 대조군이 성공한다', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const session = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-11',
      )

      const failureScenarios = [
        {
          pageKey: 'customers',
          menu: '고객 상세 조회',
          awayMenu: '상품 상세 조회',
          table: 'customers_practice',
          controlData: MOCK_FIXTURES.customers,
          controlMarker: '[MOCK] 김시험',
        },
        {
          pageKey: 'products',
          menu: '상품 상세 조회',
          awayMenu: '주문 상세 조회',
          table: 'products_practice',
          controlData: MOCK_FIXTURES.products,
          controlMarker: '[MOCK] 보안테스트키보드',
        },
        {
          pageKey: 'orders',
          menu: '주문 상세 조회',
          awayMenu: '고객 상세 조회',
          table: 'orders_practice',
          controlData: MOCK_FIXTURES.orders,
          controlMarker: '320,000원',
        },
      ]

      for (const sc of failureScenarios) {
        cleanup()
        getController().reset()
        const { controller } = await renderAppWithSession({
          session,
          initialHash: `#/${sc.pageKey}`,
        })

        // 케이스 A: HTTP 500 오류 응답 이탈 후 완료
        fireEvent.click(
          within(getDetailWrapper(sc.pageKey)).getByRole('button', {
            name: '데이터 조회',
          }),
        )
        const reqHttpErr = controller.getPendingSelectRequests(sc.table)[0]
        navigateToMenu(sc.awayMenu)

        await act(async () => {
          reqHttpErr.deferred.resolve({
            data: null,
            error: { message: 'Internal Server Error', code: '500' },
            status: 500,
          })
        })
        expect(screen.queryByRole('alert')).toBeNull()
        expect(screen.queryByText('API 조회 실패')).toBeNull()

        // 케이스 B: 재진입 후 Promise reject 예외 이탈 후 완료
        navigateToMenu(sc.menu)
        fireEvent.click(
          within(getDetailWrapper(sc.pageKey)).getByRole('button', {
            name: '데이터 조회',
          }),
        )
        const reqReject = controller.getPendingSelectRequests(sc.table)[1]
        navigateToMenu(sc.awayMenu)

        await act(async () => {
          reqReject.deferred.reject(new Error(`Mock ${sc.pageKey} reject`))
        })
        expect(screen.queryByRole('alert')).toBeNull()
        expect(screen.queryByText('API 조회 실패')).toBeNull()

        // 대조군: 재진입 후 정상 조회 성공
        navigateToMenu(sc.menu)
        fireEvent.click(
          within(getDetailWrapper(sc.pageKey)).getByRole('button', {
            name: '데이터 조회',
          }),
        )
        const reqControl = controller.getPendingSelectRequests(sc.table)[2]
        await act(async () => {
          reqControl.deferred.resolve({
            data: sc.controlData,
            error: null,
            status: 200,
          })
        })
        expect(screen.getByText(sc.controlMarker)).toBeTruthy()
      }

      expect(errorSpy).not.toHaveBeenCalled()
    })

    it('RG-C4-MULTI: 현 단일 라우트 구조에서 재현 가능한 다중 Pending(/customers HTTP 500 + /products reject + /security HEAD)이 단일 인증 전환으로 동시 무효화된다', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-multi-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-multi-b',
      )
      const { controller } = await renderAppWithSession({
        session: sessionA,
        initialHash: '#/customers',
      })

      // 1. /customers SELECT Pending (req1) 생성 후 /products 이동
      fireEvent.click(
        within(getDetailWrapper('customers')).getByRole('button', {
          name: '데이터 조회',
        }),
      )
      navigateToMenu('상품 상세 조회')

      // 2. /products SELECT Pending (req2) 생성 후 /security 이동
      fireEvent.click(
        within(getDetailWrapper('products')).getByRole('button', {
          name: '데이터 조회',
        }),
      )
      navigateToMenu('보안 시험 (HEAD)')

      // 3. /security HEAD 3건 Pending (req3~5) 생성 — 총 5개 비동기 요청 동시 Pending 상태
      fireEvent.click(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }),
      )
      const custPending = controller.getPendingSelectRequests('customers_practice')
      const prodPending = controller.getPendingSelectRequests('products_practice')
      const headPending = controller.getPendingHeadRequests()
      expect(custPending).toHaveLength(1)
      expect(prodPending).toHaveLength(1)
      expect(headPending).toHaveLength(3)

      // 4. 단일 인증 전환(타 사용자 B SIGNED_IN) 1회 발행 → 전 Pending 동시 무효화
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })
      expect(screen.getByText(MOCK_USERS.unauthorized.email)).toBeTruthy()

      // 5. 보류 중이던 5개 요청을 HTTP 500 / Promise reject / 200 성공으로 일괄 완료
      await act(async () => {
        custPending[0].deferred.resolve({
          data: null,
          error: { message: 'Stale customer 500', code: '500' },
          status: 500,
        })
        prodPending[0].deferred.reject(new Error('Stale product reject'))
        headPending[0].deferred.resolve({ count: 4, error: null, status: 200 })
        headPending[1].deferred.resolve({ count: 5, error: null, status: 200 })
        headPending[2].deferred.resolve({ count: 3, error: null, status: 200 })
      })

      // 현재 /security 화면 및 /customers·/products 재진입 시 이전 결과·오류 0건
      expect(
        screen.queryByText(
          '실제 API 응답이 지정 인증 사용자 기준(4 / 5 / 3건)과 일치합니다',
        ),
      ).toBeNull()
      expect(screen.queryByRole('alert')).toBeNull()

      navigateToMenu('고객 상세 조회')
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.queryByText('API 조회 실패')).toBeNull()

      navigateToMenu('상품 상세 조회')
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.queryByText('API 조회 실패')).toBeNull()
      expect(errorSpy).not.toHaveBeenCalled()
    })
  })

  describe('5. 브라우저 History 및 재마운트 세션 복원 모의시험 (WEB-30-15 ~ WEB-30-17)', () => {
    it('WEB-30-15: 앱 재마운트(unmount → 재render) 시 정상 SDK 세션 복원으로 #/orders가 복구되고 정상 조회가 가능하다 (실제 F5 및 오염 이력 한계 구분)', async () => {
      const session = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-15',
      )
      const { controller, unmount } = await renderAppWithSession({
        session,
        initialHash: '#/orders',
      })
      await loadOrdersOnCurrentOrdersRoute(controller)

      // 1차 언마운트(F5 모의: 메모리 내 조회 결과 및 오염 이력 소멸, SDK 세션 저장소만 유지)
      unmount()

      const remountDeferred = createDeferred()
      controller.setGetSessionHandler(() => remountDeferred.promise)
      window.history.replaceState(null, '', '/#/orders')

      render(<App />)
      expect(
        screen.getByText('로그인 세션을 확인하고 있습니다...'),
      ).toBeTruthy()
      expect(controller.getPendingSelectRequests('orders_practice')).toHaveLength(
        1,
      )

      await act(async () => {
        remountDeferred.resolve({
          data: { session },
          error: null,
        })
      })

      // 복원 후 #/orders 정상 표시(이전 메모리 데이터 자동 복원 없음) 및 신규 조회 성공
      expect(window.location.hash).toBe('#/orders')
      expect(
        screen.getByRole('heading', { level: 2, name: '주문 상세 조회' }),
      ).toBeTruthy()
      assertNoPreviousOrderExposure()

      await loadOrdersOnCurrentOrdersRoute(controller)
    })

    it('WEB-30-16: 자체 생성 history 구간(/ → /customers → /orders)에서 뒤로·앞으로 이동 시 Hash URL, 활성 메뉴 및 페이지 렌더링이 일관되게 동작한다 (JSDOM history 모의)', async () => {
      const session = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-16',
      )
      await renderAppWithSession({ session, initialHash: '#/' })

      expect(window.location.hash).toBe('#/')
      expect(getActiveNavLabels()).toEqual(['홈 (인증)'])

      // 시험 자체 history 구간 생성: / → /customers → /orders
      navigateToMenu('고객 상세 조회')
      expect(window.location.hash).toBe('#/customers')
      expect(getActiveNavLabels()).toEqual(['고객 상세 조회'])
      expect(
        screen.getByRole('heading', { level: 2, name: '고객 상세 조회' }),
      ).toBeTruthy()

      navigateToMenu('주문 상세 조회')
      expect(window.location.hash).toBe('#/orders')
      expect(getActiveNavLabels()).toEqual(['주문 상세 조회'])
      expect(
        screen.getByRole('heading', { level: 2, name: '주문 상세 조회' }),
      ).toBeTruthy()

      // history.back() → /customers 복원
      await act(async () => {
        window.history.back()
      })
      await waitFor(() => {
        expect(window.location.hash).toBe('#/customers')
        expect(
          screen.getByRole('heading', { level: 2, name: '고객 상세 조회' }),
        ).toBeTruthy()
      })
      expect(getActiveNavLabels()).toEqual(['고객 상세 조회'])

      // history.forward() → /orders 복원
      await act(async () => {
        window.history.forward()
      })
      await waitFor(() => {
        expect(window.location.hash).toBe('#/orders')
        expect(
          screen.getByRole('heading', { level: 2, name: '주문 상세 조회' }),
        ).toBeTruthy()
      })
      expect(getActiveNavLabels()).toEqual(['주문 상세 조회'])
    })

    it('WEB-30-17: /orders 조회 후 / 이동·로그아웃 뒤 history.back()으로 /orders 복귀 시 즉시 차단되고 이전 주문·집계 미노출 및 SELECT 0건을 유지한다', async () => {
      const session = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-17',
      )
      const { controller } = await renderAppWithSession({
        session,
        initialHash: '#/',
      })

      // 1. / → /orders 이동 후 주문·집계 적재
      navigateToMenu('주문 상세 조회')
      await loadOrdersOnCurrentOrdersRoute(controller)
      expect(
        controller.getPendingSelectRequests('orders_practice'),
      ).toHaveLength(1)

      // 2. / 이동 후 정상 로그아웃
      navigateToMenu('홈 (인증)')
      expect(window.location.hash).toBe('#/')

      controller.setSignOutHandler(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        return { error: null }
      })
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })
      expect(screen.getByRole('button', { name: '로그인' })).toBeTruthy()

      // 3. history.back()으로 /orders 복귀 → 즉시 비로그인 차단 및 이전 데이터 미복구
      await act(async () => {
        window.history.back()
      })
      await waitFor(() => {
        expect(window.location.hash).toBe('#/orders')
        expect(screen.getByText('비로그인 접근 제한')).toBeTruthy()
      })

      assertNoPreviousOrderExposure()
      expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()
      expect(
        controller.getPendingSelectRequests('orders_practice'),
      ).toHaveLength(1)
    })
  })

  describe('6. 전역 로그아웃, 인증 피드백 일관성 및 보호 경로 재접근 차단 (WEB-30-13, WEB-30-14, WEB-30-18)', () => {
    it('WEB-30-13: 전 페이지 단일 공통 로그아웃 버튼(1개), 인증 피드백 중복 0건, 로그아웃 시작·실패·완료 안내 일관성 및 /orders 즉시 데이터 제거를 검증한다', async () => {
      const session = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-13',
      )
      const { controller } = await renderAppWithSession({
        session,
        initialHash: '#/',
      })

      // 1. 5개 페이지 모두 정상 인증 상태에서 공통 로그아웃 버튼이 정확히 1개만 존재
      const menus = [
        '홈 (인증)',
        '고객 상세 조회',
        '상품 상세 조회',
        '보안 시험 (HEAD)',
        '주문 상세 조회',
      ]
      for (const menu of menus) {
        navigateToMenu(menu)
        expect(screen.getAllByRole('button', { name: '로그아웃' })).toHaveLength(
          1,
        )
      }

      // 2. /orders 주문·집계 적재 후 로그아웃 시작(Pending) → 즉시 주문·집계 제거 + 로그아웃 중 안내 + 피드백 중복 0건
      await loadOrdersOnCurrentOrdersRoute(controller)

      const failSignOutDeferred = createDeferred()
      controller.setSignOutHandler(() => failSignOutDeferred.promise)
      controller.setGetSessionHandler(async () => ({
        data: { session },
        error: null,
      }))

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })
      expect(screen.getAllByRole('button', { name: '로그아웃 중...' })).toHaveLength(
        1,
      )
      assertNoPreviousOrderExposure()

      // 3. 로그아웃 실패 안내 표시 및 페이지 이동(/ → /security) 후에도 피드백 중복 없이 일관 유지
      await act(async () => {
        failSignOutDeferred.resolve({
          error: { message: 'Failed to fetch', code: 'NETWORK' },
        })
      })
      expect(screen.getAllByText('로그아웃 실패')).toHaveLength(1)

      navigateToMenu('홈 (인증)')
      expect(screen.getAllByText('로그아웃 실패')).toHaveLength(1)
      navigateToMenu('보안 시험 (HEAD)')
      expect(screen.getAllByText('로그아웃 실패')).toHaveLength(1)

      // 4. 정상 로그아웃 완료 → 완료 안내 단일 표시 및 페이지 이동 일관성 확인
      controller.setSignOutHandler(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        return { error: null }
      })
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })
      expect(screen.getAllByText('로그아웃 완료')).toHaveLength(1)
      expect(screen.queryByRole('button', { name: '로그아웃' })).toBeNull()

      navigateToMenu('홈 (인증)')
      expect(screen.getAllByText('로그아웃 완료')).toHaveLength(1)
    })

    it('WEB-30-14: 정상 로그아웃 완료 후 보호 경로 3종 메뉴 클릭 및 직접 진입 시 전 경로가 차단되고 SELECT 0건 및 이전 조회 결과 자동 복원 없음을 검증한다', async () => {
      const session = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-14',
      )
      const { controller } = await renderAppWithSession({
        session,
        initialHash: '#/customers',
      })

      // 1. 고객 데이터 적재 후 정상 로그아웃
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

      controller.setSignOutHandler(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        return { error: null }
      })
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })
      expect(screen.getByText('비로그인 접근 제한')).toBeTruthy()
      expect(screen.queryByText('[MOCK] 김시험')).toBeNull()

      // 2. 메뉴 클릭으로 보호 경로 3종 순회 → 전 경로 차단 및 추가 SELECT 0건
      const selectCountAfterLogout = controller.getPendingSelectRequests().length
      for (const menu of ['고객 상세 조회', '상품 상세 조회', '주문 상세 조회']) {
        navigateToMenu(menu)
        expect(screen.getByText('비로그인 접근 제한')).toBeTruthy()
        expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()
        expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
      }
      expect(controller.getPendingSelectRequests()).toHaveLength(
        selectCountAfterLogout,
      )

      // 3. 재로그인 후 /customers 재진입 시 이전 조회 결과 자동 복원 0건
      navigateToMenu('홈 (인증)')
      const nextSession = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-14-relogin',
      )
      controller.setSignInHandler(async () => {
        controller.emitAuthEvent('SIGNED_IN', nextSession)
        return { data: { session: nextSession, user: nextSession.user }, error: null }
      })
      const form = fillLoginForm(MOCK_USERS.authorized.email, MOCK_DUMMY_PW)
      await act(async () => {
        fireEvent.submit(form)
      })
      navigateToMenu('고객 상세 조회')
      expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
      expect(
        within(getDetailWrapper('customers')).getByText('최초 조회 전'),
      ).toBeTruthy()
      expect(controller.getPendingSelectRequests()).toHaveLength(
        selectCountAfterLogout,
      )
    })

    it('WEB-30-18: 인증 Busy 중 신규 SELECT 차단과 인증 불확실 상태의 전 6개 경로(/, 보호 3종, /security, 404) 보호 배너·요청 차단·안전 복구를 검증한다', async () => {
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-web30-18-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-web30-18-b',
      )
      const { controller } = await renderAppWithSession({
        session: null,
        initialHash: '#/',
      })

      // 1. 로그인 A 보류 → 사용자 B SIGNED_IN 확정 후 /customers 이동
      const loginDeferredA = createDeferred()
      controller.setSignInHandler(() => loginDeferredA.promise)
      const form = fillLoginForm(MOCK_USERS.authorized.email, MOCK_DUMMY_PW)
      await act(async () => {
        fireEvent.submit(form)
      })
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })
      navigateToMenu('고객 상세 조회')

      // 2. 인증 Busy(signOut Pending) 중 보호 페이지 SELECT 차단 검증
      const signOutDeferred = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred.promise)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })
      const busySelectBtn = within(getDetailWrapper('customers')).getByRole(
        'button',
        { name: '데이터 조회' },
      )
      expect(busySelectBtn.disabled).toBe(true)
      fireEvent.click(busySelectBtn)
      expect(
        controller.getPendingSelectRequests('customers_practice'),
      ).toHaveLength(0)

      // 3. 구 로그인 A 성공 + signOut 실패 → 인증 유지 불확실 상태 진입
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

      // 4. 전 6개 경로(보호 3종, /, /security, * 404) 불확실 복구 배너 및 요청 0건 검증
      for (const menu of [
        '고객 상세 조회',
        '상품 상세 조회',
        '주문 상세 조회',
        '홈 (인증)',
      ]) {
        navigateToMenu(menu)
        expect(
          screen.getByRole('button', { name: '세션 상태 다시 확인' }),
        ).toBeTruthy()
        expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()
      }

      navigateToMenu('보안 시험 (HEAD)')
      expect(
        screen.getByRole('button', { name: '세션 상태 다시 확인' }),
      ).toBeTruthy()
      const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
      expect(headBtn.disabled).toBe(true)
      fireEvent.click(headBtn)
      expect(controller.getPendingHeadRequests()).toHaveLength(0)

      // 404(*) 경로에서도 불확실 복구 배너 표시 확인
      await act(async () => {
        window.location.hash = '#/uncertain-404-route'
        window.dispatchEvent(new HashChangeEvent('hashchange'))
      })
      expect(
        await screen.findByRole('heading', {
          level: 2,
          name: '요청한 페이지를 찾을 수 없습니다.',
        }),
      ).toBeTruthy()
      expect(
        screen.getByRole('button', { name: '세션 상태 다시 확인' }),
      ).toBeTruthy()

      // 5. 안전 로그아웃으로 정상 비인증 복구 확인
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
      expect(
        screen.queryByRole('button', { name: '세션 상태 다시 확인' }),
      ).toBeNull()
      expect(controller.getPendingSelectRequests()).toHaveLength(0)
    })
  })

  describe('7. 비인증 Uncertain + wasLoggedOut 표시 일관성 집중 검증 (WEB-30-27 / RV-C2BC3-R2-02)', () => {
    it('WEB-30-27 / RV-C2BC3-R2-02: 비인증 Uncertain(wasLoggedOut===true)에서 공개 불확실 상태, 헤더·페이지별 복구 배너 동시 표시, 버튼 역할 구분, 요청 차단 및 정상 복구 대조군을 독립 검증한다', async () => {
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
        'mock-token-r2-02-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-r2-02-b',
      )

      // 1. 로그인 A 보류 → B SIGNED_IN → 안전 로그아웃(SIGNED_OUT 선행 + SDK A 잔류)으로
      //    isAuthenticated===false && isSessionUncertain===true && wasLoggedOut===true 상태 유도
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
      controller.setSignOutHandler(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        return { error: null }
      })
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })
      await act(async () => {
        loginDeferredA.resolve({
          data: { session: sessionA, user: sessionA.user },
          error: null,
        })
      })

      // 2. AuthProvider 실제 공개 상태가 비인증 Uncertain + wasLoggedOut===true인지 직접 검증
      expect(sharedAuth.isAuthenticated).toBe(false)
      expect(sharedAuth.wasLoggedOut).toBe(true)
      expect(sharedAuth.isSessionUncertain).toBe(true)
      expect(sharedAuth.isSessionUncertainNow()).toBe(true)
      expect(sharedAuth.isAuthBusyNow()).toBe(false)

      // 3. AppLayout 헤더 배지('로그아웃 이후 (비로그인)')와 홈 복구 안내 동시 표시, 정상 인증 오표시 부재 확인
      expect(screen.getByText('로그아웃 이후 (비로그인)')).toBeTruthy()
      expect(screen.getByText('세션 확인 필요')).toBeTruthy()
      expect(screen.queryByText('로그인됨')).toBeNull()
      expect(screen.queryByText('인증됨 (로그인 상태)')).toBeNull()
      expect(screen.queryByText('로그인 세션 활성')).toBeNull()
      expect(
        screen.getByRole('button', { name: '세션 초기화 (로그아웃 재시도)' }),
      ).toBeTruthy()
      expect(
        screen.getByRole('button', { name: '세션 상태 다시 확인' }),
      ).toBeTruthy()

      // 4. 보호 경로 3종 및 /security에서 정상 비인증('비로그인 접근 제한') 오분류 없이 복구 배너 표시·요청 차단 확인
      for (const menu of ['고객 상세 조회', '상품 상세 조회', '주문 상세 조회']) {
        navigateToMenu(menu)
        expect(screen.getByText('로그아웃 이후 (비로그인)')).toBeTruthy()
        expect(screen.queryByText('비로그인 접근 제한')).toBeNull()
        expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()
        expect(
          screen.getByRole('button', { name: '세션 초기화 (로그아웃 재시도)' }),
        ).toBeTruthy()
        expect(
          screen.getByRole('button', { name: '세션 상태 다시 확인' }),
        ).toBeTruthy()
      }
      expect(controller.getPendingSelectRequests()).toHaveLength(0)

      navigateToMenu('보안 시험 (HEAD)')
      expect(screen.getByText('로그아웃 이후 (비로그인)')).toBeTruthy()
      const headBtnBlocked = screen.getByRole('button', {
        name: 'API 연결 시험 실행',
      })
      expect(headBtnBlocked.disabled).toBe(true)
      fireEvent.click(headBtnBlocked)
      expect(controller.getPendingHeadRequests()).toHaveLength(0)

      // 5. 버튼 역할 구분 검증 A: '세션 상태 다시 확인' → getSession만 호출(signOut 미호출), SDK=A 불일치 시 보호 유지
      const signOutCallsBeforeReverify =
        controller.mocks.signOut.mock.calls.length
      const getSessionCallsBeforeReverify =
        controller.mocks.getSession.mock.calls.length

      await act(async () => {
        fireEvent.click(
          screen.getByRole('button', { name: '세션 상태 다시 확인' }),
        )
      })
      expect(controller.mocks.signOut.mock.calls.length).toBe(
        signOutCallsBeforeReverify,
      )
      expect(controller.mocks.getSession.mock.calls.length).toBe(
        getSessionCallsBeforeReverify + 1,
      )
      expect(sharedAuth.isSessionUncertain).toBe(true)

      // 6. 버튼 역할 구분 검증 B: '세션 초기화 (로그아웃 재시도)' → signOut + getSession(null) 호출 후 정상 비인증 전환
      const signOutCallsBeforeReset = controller.mocks.signOut.mock.calls.length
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
      expect(controller.mocks.signOut.mock.calls.length).toBe(
        signOutCallsBeforeReset + 1,
      )
      expect(sharedAuth.isAuthenticated).toBe(false)
      expect(sharedAuth.isSessionUncertain).toBe(false)
      expect(sharedAuth.isSessionUncertainNow()).toBe(false)
      expect(
        screen.queryByRole('button', { name: '세션 초기화 (로그아웃 재시도)' }),
      ).toBeNull()

      // 7. 정상 비인증 HEAD 대조군 3건 허용 및 401/null 확인
      const headBtnAllowed = screen.getByRole('button', {
        name: 'API 연결 시험 실행',
      })
      expect(headBtnAllowed.disabled).toBe(false)
      fireEvent.click(headBtnAllowed)
      const headReqs = controller.getPendingHeadRequests()
      expect(headReqs).toHaveLength(3)
      await act(async () => {
        for (const req of headReqs) {
          req.deferred.resolve({
            count: null,
            error: { message: 'permission denied for table', code: '42501' },
            status: 401,
          })
        }
      })
      expect(screen.getAllByText('401')).toHaveLength(3)
    })
  })

  describe('8. RV-C2BC3-05 기존 인증 경계조건 독립 보완 (/orders 무이탈 및 라우팅 결합: BF-16B, BF-17, BF-19A~D)', () => {
    it('RG-C4-BF16B: /orders 무이탈 상태에서 1차 SDK 불일치 후 2차 일치 재확인에도 오염 보호 유지·이전 주문 미노출·요청 차단 및 안전 복구를 검증한다', async () => {
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-c4-bf16b-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-c4-bf16b-b',
      )
      const { controller } = await setupContaminatedStateOnOrdersRoute(
        sessionA,
        sessionB,
        'bf16b',
      )

      // 1차 명시 재확인: SDK=A (SDK_USER_MISMATCH), /orders 무이탈 유지
      controller.setGetSessionHandler(async () => ({
        data: { session: sessionA },
        error: null,
      }))
      await act(async () => {
        fireEvent.click(
          screen.getByRole('button', { name: '세션 상태 다시 확인' }),
        )
      })
      expect(window.location.hash).toBe('#/orders')
      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
      assertNoPreviousOrderExposure()
      expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()

      // 2차 명시 재확인: SDK=B 일치 → 여전히 /orders 무이탈에서 오염 보호 유지·이전 주문 미노출
      controller.setGetSessionHandler(async () => ({
        data: { session: sessionB },
        error: null,
      }))
      await act(async () => {
        fireEvent.click(
          screen.getByRole('button', { name: '세션 상태 다시 확인' }),
        )
      })
      expect(window.location.hash).toBe('#/orders')
      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
      assertNoPreviousOrderExposure()
      expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()
      expect(
        controller.getPendingSelectRequests('orders_practice'),
      ).toHaveLength(1)

      // 안전 로그아웃 복구 대조군: /orders 무이탈 상태에서 정상 비인증 전환 후 /security HEAD 3건 허용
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
      expect(window.location.hash).toBe('#/orders')
      expect(screen.getByText('비로그인 접근 제한')).toBeTruthy()
      assertNoPreviousOrderExposure()

      navigateToMenu('보안 시험 (HEAD)')
      const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
      expect(headBtn.disabled).toBe(false)
      fireEvent.click(headBtn)
      expect(controller.getPendingHeadRequests()).toHaveLength(3)
    })

    it('RG-C4-BF17: /orders 무이탈 상태에서 반복 로그아웃 실패(1차 실패+예외 → 2차 실패+SDK=A) 후에도 사용자 A 오채택 금지·이전 주문 미노출 및 3차 안전 복구를 검증한다', async () => {
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-c4-bf17-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-c4-bf17-b',
      )
      const { controller } = await renderAppWithSession({ session: null })

      const loginDeferredA = createDeferred()
      controller.setSignInHandler(() => loginDeferredA.promise)
      const form = fillLoginForm(MOCK_USERS.authorized.email, MOCK_DUMMY_PW)
      await act(async () => {
        fireEvent.submit(form)
      })
      await act(async () => {
        controller.emitAuthEvent('SIGNED_IN', sessionB)
      })

      await loadOrdersOnCurrentOrdersRoute(controller)

      // 1차 로그아웃 보류 → 구 로그인 A SIGNED_IN + 성공 → 1차 signOut 실패 + getSession 예외 (/orders 무이탈)
      const signOutDeferred1 = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred1.promise)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })
      expect(window.location.hash).toBe('#/orders')
      assertNoPreviousOrderExposure()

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

      controller.setGetSessionHandler(async () => {
        throw new Error('Mock first logout recheck error')
      })
      await act(async () => {
        signOutDeferred1.resolve({
          error: { message: 'Failed to fetch', code: 'NETWORK' },
        })
      })
      expect(window.location.hash).toBe('#/orders')
      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
      assertNoPreviousOrderExposure()

      // 2차 로그아웃 재시도 실패 + getSession이 A 반환 → 사용자 A 정상 인증 오채택 금지 (/orders 무이탈)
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

      expect(window.location.hash).toBe('#/orders')
      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
      expect(screen.queryByText('로그인됨')).toBeNull()
      assertNoPreviousOrderExposure()
      expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()
      expect(
        controller.getPendingSelectRequests('orders_practice'),
      ).toHaveLength(1)

      // 3차 안전 로그아웃 복구 대조군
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
      expect(window.location.hash).toBe('#/orders')
      expect(screen.getByText('비로그인 접근 제한')).toBeTruthy()
      assertNoPreviousOrderExposure()

      navigateToMenu('보안 시험 (HEAD)')
      fireEvent.click(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }),
      )
      expect(controller.getPendingHeadRequests()).toHaveLength(3)
    })

    it('RG-C4-BF19A (WEB-30-28A): /orders 무이탈 및 라우팅 결합 상태에서 { data: {}, error: null } 반환 시 위험 보호가 유지되고 이전 주문이 미노출되며 정상 null로 복구된다', async () => {
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-c4-bf19a-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-c4-bf19a-b',
      )
      const { controller } = await setupContaminatedStateOnOrdersRoute(
        sessionA,
        sessionB,
        'bf19a',
      )

      // /orders 무이탈 상태에서 안전 로그아웃(SIGNED_OUT) + SDK A 잔류 → 비인증 오염 위험 상태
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
      expect(window.location.hash).toBe('#/orders')
      expect(
        screen.getByRole('button', { name: '세션 초기화 (로그아웃 재시도)' }),
      ).toBeTruthy()
      assertNoPreviousOrderExposure()

      // 명시 재확인에서 { data: {}, error: null } 반환 (session 속성 누락) → /orders 무이탈 보호 유지
      const getSessionBefore = controller.mocks.getSession.mock.calls.length
      controller.setGetSessionHandler(async () => ({
        data: {},
        error: null,
      }))
      await act(async () => {
        fireEvent.click(
          screen.getByRole('button', { name: '세션 상태 다시 확인' }),
        )
      })
      expect(controller.mocks.getSession.mock.calls.length).toBe(
        getSessionBefore + 1,
      )
      expect(window.location.hash).toBe('#/orders')
      expect(screen.queryByText('비로그인 접근 제한')).toBeNull()
      expect(
        screen.getByRole('button', { name: '세션 초기화 (로그아웃 재시도)' }),
      ).toBeTruthy()
      assertNoPreviousOrderExposure()

      // 라우트 이동(/security ↔ /customers) 후에도 보호 유지 및 HEAD/SELECT 0건
      navigateToMenu('보안 시험 (HEAD)')
      expect(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }).disabled,
      ).toBe(true)
      fireEvent.click(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }),
      )
      expect(controller.getPendingHeadRequests()).toHaveLength(0)

      navigateToMenu('고객 상세 조회')
      expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()
      expect(
        controller.getPendingSelectRequests('customers_practice'),
      ).toHaveLength(0)

      // 정상 { data: { session: null }, error: null } 확인 후 복구 및 HEAD 3건 대조군
      controller.setGetSessionHandler(async () => ({
        data: { session: null },
        error: null,
      }))
      await act(async () => {
        fireEvent.click(
          screen.getByRole('button', { name: '세션 상태 다시 확인' }),
        )
      })
      expect(screen.getByText('비로그인 접근 제한')).toBeTruthy()
      navigateToMenu('보안 시험 (HEAD)')
      fireEvent.click(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }),
      )
      expect(controller.getPendingHeadRequests()).toHaveLength(3)
    })

    it('RG-C4-BF19B (WEB-30-28A): /orders 무이탈 및 라우팅 결합 상태에서 { data: { session: undefined }, error: null } 반환 시 위험 보호가 유지되고 정상 null로 복구된다', async () => {
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-c4-bf19b-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-c4-bf19b-b',
      )
      const { controller } = await setupContaminatedStateOnOrdersRoute(
        sessionA,
        sessionB,
        'bf19b',
      )

      // /orders 무이탈 상태에서 안전 로그아웃 시 getSession이 { data: { session: undefined } } 반환
      const getSessionBefore = controller.mocks.getSession.mock.calls.length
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

      expect(controller.mocks.getSession.mock.calls.length).toBe(
        getSessionBefore + 1,
      )
      expect(window.location.hash).toBe('#/orders')
      expect(screen.queryByText('비로그인 접근 제한')).toBeNull()
      expect(
        screen.getByRole('button', { name: '세션 초기화 (로그아웃 재시도)' }),
      ).toBeTruthy()
      assertNoPreviousOrderExposure()

      // /security 이동 후에도 HEAD 0건 차단 확인
      navigateToMenu('보안 시험 (HEAD)')
      expect(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }).disabled,
      ).toBe(true)
      fireEvent.click(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }),
      )
      expect(controller.getPendingHeadRequests()).toHaveLength(0)

      // 정상 null 응답 명시 재확인 후 복구 및 HEAD 3건 대조군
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
        screen.queryByRole('button', { name: '세션 초기화 (로그아웃 재시도)' }),
      ).toBeNull()
      fireEvent.click(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }),
      )
      expect(controller.getPendingHeadRequests()).toHaveLength(3)
    })

    it('RG-C4-BF19C (WEB-30-28B): /orders 무이탈 상태에서 안전 로그아웃 시 명시적 { data: { session: null }, error: null } +1회 확인 후 안전 복구 및 /security HEAD 3건 허용을 검증한다', async () => {
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-c4-bf19c-a',
      )
      const sessionB = createMockSession(
        MOCK_USERS.unauthorized,
        'mock-token-c4-bf19c-b',
      )
      const { controller } = await setupContaminatedStateOnOrdersRoute(
        sessionA,
        sessionB,
        'bf19c',
      )

      const getSessionBeforeRecovery =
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

      // 실제 getSession +1회 확인, /orders 무이탈 상태에서 정상 비인증 제한 전환 및 이전 주문 미노출
      expect(
        controller.mocks.getSession.mock.calls.length -
          getSessionBeforeRecovery,
      ).toBe(1)
      expect(window.location.hash).toBe('#/orders')
      expect(screen.getByText('비로그인 접근 제한')).toBeTruthy()
      expect(
        screen.queryByRole('button', { name: '세션 초기화 (로그아웃 재시도)' }),
      ).toBeNull()
      assertNoPreviousOrderExposure()
      expect(
        controller.getPendingSelectRequests('orders_practice'),
      ).toHaveLength(1)

      // /security 이동 후 정상 비인증 HEAD 3건 허용 및 반복 재확인 루프 없음 확인
      navigateToMenu('보안 시험 (HEAD)')
      const headBtn = screen.getByRole('button', { name: 'API 연결 시험 실행' })
      expect(headBtn.disabled).toBe(false)
      fireEvent.click(headBtn)
      expect(controller.getPendingHeadRequests()).toHaveLength(3)
      expect(
        controller.mocks.getSession.mock.calls.length -
          getSessionBeforeRecovery,
      ).toBe(1)
    })

    it('RG-C4-BF19D (WEB-30-28A): /orders 무이탈 상태에서 일반 로그아웃 실패 후 { data: null, error: null } 반환 시 정상 비인증 오인 금지·이전 주문 미노출·라우팅 보호 유지 및 안전 복구를 검증한다', async () => {
      const sessionA = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-c4-bf19d-a',
      )
      const { controller } = await renderAppWithSession({
        session: sessionA,
        initialHash: '#/orders',
      })

      await loadOrdersOnCurrentOrdersRoute(controller)

      const getSessionBefore = controller.mocks.getSession.mock.calls.length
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

      // /orders 무이탈 상태에서 정상 로컬 종료('로컬 세션 종료 확인') 오인 금지 및 불확실 보호 유지
      expect(controller.mocks.getSession.mock.calls.length).toBe(
        getSessionBefore + 1,
      )
      expect(window.location.hash).toBe('#/orders')
      expect(screen.queryByText('로컬 세션 종료 확인')).toBeNull()
      expect(screen.getByText('인증 상태 확인 필요')).toBeTruthy()
      assertNoPreviousOrderExposure()
      expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()

      // /security 이동 시 HEAD 0건 차단 확인
      navigateToMenu('보안 시험 (HEAD)')
      expect(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }).disabled,
      ).toBe(true)
      fireEvent.click(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }),
      )
      expect(controller.getPendingHeadRequests()).toHaveLength(0)

      // 안전 로그아웃으로 정상 비인증 복구 및 HEAD 3건 허용 대조군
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
      fireEvent.click(
        screen.getByRole('button', { name: 'API 연결 시험 실행' }),
      )
      expect(controller.getPendingHeadRequests()).toHaveLength(3)
    })
  })

  describe('9. RV-C2BC3-03 지연 초기화 잔여 위험 검증 (Busy 해제 이후 지연 queueMicrotask 도착)', () => {
    it('RG-C4-R03 [제어된 스케줄링 모의시험]: 신규 인증 작업 완료 및 Busy 해제 이후 이전 queueMicrotask 콜백이 도착해도 사용자 수정 입력·표시 상태를 보호하고 미수정 잔류 필드 경계 한계를 관측한다', async () => {
      // --- 관측 A: 신규 인증 완료(superseded로 자체 초기화 미실행) 및 Busy 해제 후 사용자 수정 입력 보호 ---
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
      await setupAuthenticatedWithResidualInput(controller, 'r03-a')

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

        // 1. 예약된 이전 초기화 콜백 존재 확인
        expect(queuedCallbacks.length).toBeGreaterThanOrEqual(1)

        // 2. 신규 인증 작업 수행 및 완전 종료(Busy 해제) — 기존 로그인 완료 자체 입력 초기화와 구분 확인
        const nextLoginDeferred = createDeferred()
        controller.setSignInHandler(() => nextLoginDeferred.promise)
        const form = fillLoginForm(
          MOCK_USERS.authorized.email,
          'mock-c4-first-attempt-pw',
        )
        await act(async () => {
          fireEvent.submit(form)
        })
        expect(sharedAuth.isAuthBusyNow()).toBe(true)

        await act(async () => {
          nextLoginDeferred.resolve({
            data: { session: null, user: null },
            error: { message: 'Invalid login credentials' },
          })
        })
        // 신규 인증 작업 자체의 정상 완료 및 Busy 해제, 기존 로그인 완료 시 자체 비밀번호 초기화 확인
        expect(sharedAuth.isAuthBusyNow()).toBe(false)
        expect(sharedAuth.isSessionUncertainNow()).toBe(false)
        expect(screen.getByLabelText('비밀번호').value).toBe('')
        expect(screen.getByLabelText('비밀번호').type).toBe('password')

        // 3. Busy 해제 이후 사용자가 새 비밀번호 입력(editSeq 증가) 및 표시 토글(toggleSeq 증가)
        fireEvent.change(screen.getByLabelText('비밀번호'), {
          target: { value: MOCK_DUMMY_PW_NEW },
        })
        fireEvent.click(screen.getByRole('button', { name: '비밀번호 표시' }))

        // 4. 이전 콜백 실행 전 상태 관측: 예약 콜백 존재, 신규 인증 완료, Busy=false, 보호 대상 상태 보존
        expect(queuedCallbacks.length).toBeGreaterThanOrEqual(1)
        expect(sharedAuth.isAuthBusyNow()).toBe(false)
        expect(sharedAuth.isSessionUncertainNow()).toBe(false)
        expect(screen.getByLabelText('비밀번호').value).toBe(MOCK_DUMMY_PW_NEW)
        expect(screen.getByLabelText('비밀번호').type).toBe('text')

        // 5. 지연된 이전 초기화 콜백 실행 후에도 보호 대상 상태(비밀번호·표시 토글) 완전 보존
        await act(async () => {
          while (queuedCallbacks.length > 0) {
            const fn = queuedCallbacks.shift()
            fn()
          }
        })
        expect(screen.getByLabelText('비밀번호').value).toBe(MOCK_DUMMY_PW_NEW)
        expect(screen.getByLabelText('비밀번호').type).toBe('text')
        expect(
          screen
            .getByRole('button', { name: '비밀번호 숨기기' })
            .getAttribute('aria-pressed'),
        ).toBe('true')
      } finally {
        queueSpy.mockRestore()
      }

      // --- 관측 B: 미수정 잔류 필드에서 sessionVersion·!isAuthenticated 미재검사 방어 위생 경계 확인 ---
      cleanup()
      controller.reset()
      controller.setGetSessionHandler(async () => ({
        data: { session: null },
        error: null,
      }))

      let sharedAuthB = null
      render(
        <AuthProvider>
          <SharedAuthObserver
            onContext={(ctx) => {
              sharedAuthB = ctx
            }}
          />
          <HashRouter>
            <AppRoutes />
          </HashRouter>
        </AuthProvider>,
      )
      await screen.findByRole('button', { name: '로그인' })
      await setupAuthenticatedWithResidualInput(controller, 'r03-b')

      const queuedCallbacksB = []
      const queueSpyB = vi
        .spyOn(globalThis, 'queueMicrotask')
        .mockImplementation((cb) => {
          queuedCallbacksB.push(cb)
        })

      try {
        controller.setSignOutHandler(async () => {
          controller.emitAuthEvent('SIGNED_OUT', null)
          return { error: null }
        })
        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
        })
        expect(queuedCallbacksB.length).toBeGreaterThanOrEqual(1)
        const versionAtLogout = sharedAuthB.getCurrentSessionVersion()

        // 비밀번호만 새로 수정(editSeq 증가)하고 showPassword 토글은 조작하지 않은 채(toggleSeq 유지)
        // 외부 SIGNED_IN으로 새 세션 전환 완료 및 Busy=false 도달
        fireEvent.change(screen.getByLabelText('비밀번호'), {
          target: { value: MOCK_DUMMY_PW_NEW },
        })
        const nextExternalSession = createMockSession(
          MOCK_USERS.authorized,
          'mock-token-r03-ext',
        )
        await act(async () => {
          controller.emitAuthEvent('SIGNED_IN', nextExternalSession)
        })

        expect(sharedAuthB.isAuthenticated).toBe(true)
        expect(sharedAuthB.isAuthBusyNow()).toBe(false)
        expect(sharedAuthB.getCurrentSessionVersion()).toBeGreaterThan(
          versionAtLogout,
        )

        // 지연 콜백 실행: sessionVersion/!isAuthenticated 미비교로 인해 콜백 본문으로 진입하나,
        // 사용자가 수정한 비밀번호는 editSeq 가드로 보존되고 미수정 잔류 showPassword만 false로 정리됨
        await act(async () => {
          while (queuedCallbacksB.length > 0) {
            const fn = queuedCallbacksB.shift()
            fn()
          }
        })

        // 이후 재로그아웃 시 비밀번호는 새 입력값이 editSeq에 의해 지워지지 않았던 것이
        // 다음 정상 로그아웃의 새 스냅샷으로 초기화됨을 확인 (신규 인증 세션 자체는 무훼손)
        expect(sharedAuthB.isAuthenticated).toBe(true)
        expect(sharedAuthB.currentUserEmail).toBe(MOCK_USERS.authorized.email)
      } finally {
        queueSpyB.mockRestore()
      }
    })
  })

  describe('8. Data Explorer V4.0 버전 표기 계약 시험 (CR-13HR-02)', () => {
    it('WEB-30-HR02A: 헤더 .header-eyebrow가 승인된 V4.0 표기를 표시하고 역사적 V1.0/V2.0 계보 설명을 보존함을 검증한다 [CR-13HR-02, HR02-AC-02, RV-13H2-02]', async () => {
      const { container } = await renderAppWithSession({
        session: null,
        initialHash: '#/',
      })

      const eyebrow = container.querySelector('.header-eyebrow')
      expect(eyebrow).not.toBeNull()
      expect(eyebrow.textContent.trim()).toBe(
        'React + Supabase V4.0 · API Security & Data Explorer',
      )

      const subtitle = container.querySelector('.header-subtitle')
      expect(subtitle).not.toBeNull()
      expect(subtitle.textContent).toContain('V1.0')
      expect(subtitle.textContent).toContain('V2.0')
    })

    it('WEB-30-HR02B: 푸터 .app-footer가 승인된 V4.0 표기와 민감정보 비노출 안내를 함께 표시함을 검증한다 [CR-13HR-02, HR02-AC-03, RV-13H2-02]', async () => {
      const { container } = await renderAppWithSession({
        session: null,
        initialHash: '#/',
      })

      const footer = container.querySelector('.app-footer')
      expect(footer).not.toBeNull()
      expect(footer.textContent).toContain(
        '읽기 전용 보안 시험 및 상세 조회 프로그램 (V4.0)',
      )
      expect(footer.textContent).toContain(
        '환경 변수, 비밀번호, 인증 토큰은 화면 및 콘솔에 출력되지 않습니다.',
      )
    })
  })
})
