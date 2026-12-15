import { StrictMode } from 'react'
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
import CustomerList from '../src/components/CustomerList'
import ProductList from '../src/components/ProductList'
import OrderList from '../src/components/OrderList'

/**
 * 모의 컨트롤러 인스턴스를 반환한다.
 */
function getController() {
  if (!mockController.current) {
    mockController.current = createMockSupabaseController()
  }
  return mockController.current
}

/**
 * 지정 인증 사용자로 로그인된 초기 상태의 App을 렌더링한다.
 *
 * @param {{ strictMode?: boolean }} [options]
 */
async function renderAuthenticatedApp({ strictMode = false } = {}) {
  const controller = getController()
  const authSession = createMockSession(MOCK_USERS.authorized, 'mock-token-auth')

  controller.setGetSessionHandler(async () => ({
    data: { session: authSession },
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

  // 초기 세션 확인 완료 대기
  await screen.findByRole('button', { name: '로그아웃' })

  return { ...rendered, controller, authSession }
}

/**
 * 현재 활성화된 상세 조회 탭 패널 요소를 반환한다.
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

describe('WEB-17 비동기 지연 응답 차단 및 결함 재현 자동화 시험', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('WEB-17A: 고객 조회 진행 중 로그아웃 완료 후 도착한 기존 고객 응답을 차단한다', async () => {
    const { controller } = await renderAuthenticatedApp()
    navigateToMenu('고객 상세 조회')

    const customerPanel = getDetailPanel('customers')
    fireEvent.click(within(customerPanel).getByRole('button', { name: '데이터 조회' }))

    const pending = controller.getPendingSelectRequests('customers_practice')
    expect(pending).toHaveLength(1)

    // 로그아웃 완료 (SIGNED_OUT + signOut 정상 반환)
    controller.setSignOutHandler(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })

    expect(
      screen.getByText('상세 데이터 조회 화면은 로그인 후 이용할 수 있습니다.'),
    ).toBeTruthy()

    // 로그아웃 완료 이후 기존 사용자의 지연 응답 도착
    await act(async () => {
      pending[0].deferred.resolve({
        data: MOCK_FIXTURES.customers,
        error: null,
        status: 200,
      })
    })

    expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
    expect(screen.queryByText('mock-c1@test.invalid')).toBeNull()
    expect(
      screen.getByText('상세 데이터 조회 화면은 로그인 후 이용할 수 있습니다.'),
    ).toBeTruthy()
  })

  it('WEB-17B: 상품 조회 진행 중 로그아웃 완료 후 도착한 기존 상품 응답을 차단한다', async () => {
    const { controller } = await renderAuthenticatedApp()

    navigateToMenu('상품 상세 조회')
    const productPanel = getDetailPanel('products')
    fireEvent.click(within(productPanel).getByRole('button', { name: '데이터 조회' }))

    const pending = controller.getPendingSelectRequests('products_practice')
    expect(pending).toHaveLength(1)

    controller.setSignOutHandler(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })

    await act(async () => {
      pending[0].deferred.resolve({
        data: MOCK_FIXTURES.products,
        error: null,
        status: 200,
      })
    })

    expect(screen.queryByText('[MOCK] 보안테스트키보드')).toBeNull()
    expect(screen.queryByText('55,000원')).toBeNull()
    expect(
      screen.getByText('상세 데이터 조회 화면은 로그인 후 이용할 수 있습니다.'),
    ).toBeTruthy()
  })

  it('WEB-17C: 주문 조회 진행 중 로그아웃 완료 후 도착한 기존 주문 및 집계 응답을 차단한다', async () => {
    const { controller } = await renderAuthenticatedApp()

    navigateToMenu('주문 상세 조회')
    const orderPanel = getDetailPanel('orders')
    fireEvent.click(within(orderPanel).getByRole('button', { name: '데이터 조회' }))

    const pending = controller.getPendingSelectRequests('orders_practice')
    expect(pending).toHaveLength(1)

    controller.setSignOutHandler(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })

    await act(async () => {
      pending[0].deferred.resolve({
        data: MOCK_FIXTURES.orders,
        error: null,
        status: 200,
      })
    })

    expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
    expect(screen.queryByText('[MOCK] 보안테스트키보드')).toBeNull()
    expect(screen.queryByText('320,000원')).toBeNull()
    expect(screen.queryByText('전체 주문 건수')).toBeNull()
    expect(
      screen.getByText('상세 데이터 조회 화면은 로그인 후 이용할 수 있습니다.'),
    ).toBeTruthy()
  })

  it('WEB-17D: 지정 사용자 조회 중 미허용 사용자 전환 및 0건 조회 후 도착한 이전 응답을 차단한다', async () => {
    const { controller } = await renderAuthenticatedApp()
    navigateToMenu('고객 상세 조회')

    // 1. 지정 사용자 조회 시작
    const firstPanel = getDetailPanel('customers')
    fireEvent.click(within(firstPanel).getByRole('button', { name: '데이터 조회' }))

    const reqAfterFirst = controller.getPendingSelectRequests('customers_practice')
    expect(reqAfterFirst).toHaveLength(1)
    const authUserRequest = reqAfterFirst[0]

    // 2. 미허용 사용자로 인증 세션 전환
    const unauthSession = createMockSession(
      MOCK_USERS.unauthorized,
      'mock-token-unauth',
    )
    await act(async () => {
      controller.emitAuthEvent('SIGNED_IN', unauthSession)
    })

    expect(screen.getAllByText(MOCK_USERS.unauthorized.email).length).toBeGreaterThan(0)
    const switchedPanel = getDetailPanel('customers')
    expect(within(switchedPanel).getByText('최초 조회 전')).toBeTruthy()

    // 3. 미허용 사용자 조회 실행 → RLS 0건 응답 완료
    fireEvent.click(within(switchedPanel).getByRole('button', { name: '데이터 조회' }))
    const reqAfterSecond = controller.getPendingSelectRequests('customers_practice')
    expect(reqAfterSecond).toHaveLength(2)
    const unauthUserRequest = reqAfterSecond[1]

    await act(async () => {
      unauthUserRequest.deferred.resolve({
        data: [],
        error: null,
        status: 200,
      })
    })

    expect(within(switchedPanel).getByText('조회 결과 없음')).toBeTruthy()
    expect(
      within(switchedPanel).getByText('조회된 고객 데이터가 없습니다. (0건)'),
    ).toBeTruthy()

    // 4. 이전 지정 사용자의 지연 응답 도착 → 차단되어야 함
    await act(async () => {
      authUserRequest.deferred.resolve({
        data: MOCK_FIXTURES.customers,
        error: null,
        status: 200,
      })
    })

    expect(within(switchedPanel).getByText('조회 결과 없음')).toBeTruthy()
    expect(
      within(switchedPanel).getByText('조회된 고객 데이터가 없습니다. (0건)'),
    ).toBeTruthy()
    expect(within(switchedPanel).queryByText('[MOCK] 김시험')).toBeNull()
  })

  it('WEB-17E: 동일 사용자 중복 조회 차단 및 동일 틱 연속 호출의 역순 완료 시 최신 응답 유지', async () => {
    const controller = getController()

    // 1. 정상 UI 클릭 시 로딩 중 중복 요청 차단 검증
    const firstRender = render(
      <CustomerList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )

    const queryButton = within(firstRender.container).getByRole('button', {
      name: '데이터 조회',
    })
    fireEvent.click(queryButton)
    expect(queryButton.disabled).toBe(true)
    fireEvent.click(queryButton)
    expect(controller.getPendingSelectRequests('customers_practice')).toHaveLength(1)

    await act(async () => {
      controller
        .getPendingSelectRequests('customers_practice')[0]
        .deferred.resolve({
          data: MOCK_FIXTURES.customers,
          error: null,
          status: 200,
        })
    })
    firstRender.unmount()

    // 2. 동일 이벤트 틱 이중 호출로 2개 요청이 동시에 생성될 때 역순 완료(최신 먼저 → 이전 나중) 검증
    controller.reset()
    const secondRender = render(
      <CustomerList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    const sameTickButton = within(secondRender.container).getByRole('button', {
      name: '데이터 조회',
    })

    await act(async () => {
      sameTickButton.click()
      sameTickButton.click()
    })

    const requests = controller.getPendingSelectRequests('customers_practice')
    expect(requests).toHaveLength(2)

    // 최신 요청(2번)을 먼저 완료
    await act(async () => {
      requests[1].deferred.resolve({
        data: MOCK_FIXTURES.customersLatest,
        error: null,
        status: 200,
      })
    })
    expect(
      within(secondRender.container).getByText('[MOCK] 최신응답고객'),
    ).toBeTruthy()

    // 이전 요청(1번)을 나중에 완료 → requestIdRef 비교로 차단되어야 함
    await act(async () => {
      requests[0].deferred.resolve({
        data: MOCK_FIXTURES.customers,
        error: null,
        status: 200,
      })
    })

    expect(
      within(secondRender.container).getByText('[MOCK] 최신응답고객'),
    ).toBeTruthy()
    expect(within(secondRender.container).queryByText('[MOCK] 김시험')).toBeNull()
  })

  it('WEB-17F: 고객·상품·주문 컴포넌트 언마운트 이후 응답 도착 시 상태 반영 및 오류 없음', async () => {
    const controller = getController()
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})

    // CustomerList 언마운트 후 응답
    const cView = render(
      <CustomerList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
      />,
    )
    fireEvent.click(within(cView.container).getByRole('button', { name: '데이터 조회' }))
    const cReq = controller.getPendingSelectRequests('customers_practice')[0]
    cView.unmount()

    // ProductList 언마운트 후 응답
    const pView = render(
      <ProductList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
      />,
    )
    fireEvent.click(within(pView.container).getByRole('button', { name: '데이터 조회' }))
    const pReq = controller.getPendingSelectRequests('products_practice')[0]
    pView.unmount()

    // OrderList 언마운트 후 응답
    const oView = render(
      <OrderList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
      />,
    )
    fireEvent.click(within(oView.container).getByRole('button', { name: '데이터 조회' }))
    const oReq = controller.getPendingSelectRequests('orders_practice')[0]
    oView.unmount()

    await act(async () => {
      cReq.deferred.resolve({
        data: MOCK_FIXTURES.customers,
        error: null,
        status: 200,
      })
      pReq.deferred.resolve({
        data: MOCK_FIXTURES.products,
        error: null,
        status: 200,
      })
      oReq.deferred.resolve({
        data: MOCK_FIXTURES.orders,
        error: null,
        status: 200,
      })
    })

    expect(cView.container.innerHTML).toBe('')
    expect(pView.container.innerHTML).toBe('')
    expect(oView.container.innerHTML).toBe('')
    expect(consoleErrorSpy).not.toHaveBeenCalled()
  })

  it('WEB-17G: 사용자 전환 후 이전 세션의 HTTP 오류 및 네트워크 예외가 현재 화면에 노출되지 않는다', async () => {
    const { controller } = await renderAuthenticatedApp()

    // 1. 고객 페이지에서 HTTP 오류 예정 요청 시작 → 미허용 사용자 전환 → 지연 HTTP 500 차단 확인
    navigateToMenu('고객 상세 조회')
    fireEvent.click(
      within(getDetailPanel('customers')).getByRole('button', { name: '데이터 조회' }),
    )
    const custReq = controller.getPendingSelectRequests('customers_practice')[0]

    await act(async () => {
      controller.emitAuthEvent(
        'SIGNED_IN',
        createMockSession(MOCK_USERS.unauthorized, 'mock-token-unauth-cust'),
      )
    })

    await act(async () => {
      custReq.deferred.resolve({
        data: null,
        error: { message: 'Internal Server Error', code: '500' },
        status: 500,
      })
    })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(within(getDetailPanel('customers')).getByText('최초 조회 전')).toBeTruthy()

    // 2. 지정 사용자 재전환 후 상품 페이지에서 네트워크 예외 예정 요청 시작 → 미허용 사용자 전환 → 지연 예외 차단 확인
    await act(async () => {
      controller.emitAuthEvent(
        'SIGNED_IN',
        createMockSession(MOCK_USERS.authorized, 'mock-token-auth-prod'),
      )
    })
    navigateToMenu('상품 상세 조회')
    fireEvent.click(
      within(getDetailPanel('products')).getByRole('button', { name: '데이터 조회' }),
    )
    const prodReq = controller.getPendingSelectRequests('products_practice')[0]

    await act(async () => {
      controller.emitAuthEvent(
        'SIGNED_IN',
        createMockSession(MOCK_USERS.unauthorized, 'mock-token-unauth'),
      )
    })

    await act(async () => {
      prodReq.deferred.reject(new TypeError('Failed to fetch'))
    })

    // 새 사용자 화면에 오류 배너가 절대 노출되지 않아야 함
    expect(screen.queryByRole('alert')).toBeNull()
    expect(within(getDetailPanel('products')).getByText('최초 조회 전')).toBeTruthy()

    // 4. 동일 세션에서 발생한 오류는 실제 운영 서비스(normalizeQueryError)로 정규화 표시됨을 검증
    fireEvent.click(
      within(getDetailPanel('products')).getByRole('button', { name: '데이터 조회' }),
    )
    const currProdReq = controller.getPendingSelectRequests('products_practice')[1]
    await act(async () => {
      currProdReq.deferred.resolve({
        data: null,
        error: { message: 'permission denied for table', code: '42501' },
        status: 403,
      })
    })

    const productPanel = getDetailPanel('products')
    expect(within(productPanel).getByText('API 조회 실패')).toBeTruthy()
    expect(
      within(productPanel).getByText(
        '접근 권한이 없어 데이터를 조회할 수 없습니다. 로그인 세션 및 권한을 확인해 주세요.',
      ),
    ).toBeTruthy()
    expect(within(productPanel).queryByText('조회 결과 없음')).toBeNull()
  })

  it('WEB-17H: V1.0 HEAD API 시험 진행 중 로그아웃 및 사용자 전환 이후 이전 응답을 차단한다', async () => {
    const { controller } = await renderAuthenticatedApp()
    navigateToMenu('보안 시험 (HEAD)')

    // 1. V1.0 API 연결 시험 시작 (3개 테이블 HEAD 요청)
    fireEvent.click(screen.getByRole('button', { name: 'API 연결 시험 실행' }))
    const firstBatch = controller.getPendingHeadRequests()
    expect(firstBatch).toHaveLength(3)

    // 2. 로그아웃 완료
    controller.setSignOutHandler(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })

    // 3. 로그아웃 이후 이전 HEAD 응답 도착 → 차단되어야 함
    await act(async () => {
      firstBatch[0].deferred.resolve({ count: 4, error: null, status: 200 })
      firstBatch[1].deferred.resolve({ count: 5, error: null, status: 200 })
      firstBatch[2].deferred.resolve({ count: 3, error: null, status: 200 })
    })

    expect(screen.queryByText('지정 인증 사용자 기준 일치')).toBeNull()
    expect(screen.getByText('실제 API 응답 결과가 아직 없습니다.')).toBeTruthy()

    // 4. 지정 사용자 재로그인 후 V1.0 시험 시작 → 미허용 사용자 전환 → 지연 응답 차단 검증
    await act(async () => {
      controller.emitAuthEvent(
        'SIGNED_IN',
        createMockSession(MOCK_USERS.authorized, 'mock-token-auth-2'),
      )
    })

    fireEvent.click(screen.getByRole('button', { name: 'API 연결 시험 실행' }))
    const allHead = controller.getPendingHeadRequests()
    expect(allHead).toHaveLength(6)
    const secondBatch = allHead.slice(3, 6)

    await act(async () => {
      controller.emitAuthEvent(
        'SIGNED_IN',
        createMockSession(MOCK_USERS.unauthorized, 'mock-token-unauth-2'),
      )
    })

    await act(async () => {
      secondBatch[0].deferred.resolve({ count: 4, error: null, status: 200 })
      secondBatch[1].deferred.resolve({ count: 5, error: null, status: 200 })
      secondBatch[2].deferred.resolve({ count: 3, error: null, status: 200 })
    })

    expect(screen.queryByText('지정 인증 사용자 기준 일치')).toBeNull()
    expect(screen.getByText('실제 API 응답 결과가 아직 없습니다.')).toBeTruthy()
  })

  describe('WEB-17I (D-02 결함 재현 시험): 로그아웃 진행 중(signOut 완료 전/후) 지연 응답 검증', () => {
    it('WEB-17I-1 [완료 이전 - 상세 주문/집계]: 로그아웃 클릭 직후 signOut 보류 중 도착한 주문·집계 응답이 화면에 표시되지 않아야 한다', async () => {
      const { controller } = await renderAuthenticatedApp()

      navigateToMenu('주문 상세 조회')
      fireEvent.click(
        within(getDetailPanel('orders')).getByRole('button', { name: '데이터 조회' }),
      )

      const orderReq = controller.getPendingSelectRequests('orders_practice')[0]
      const signOutDeferred = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred.promise)

      // 로그아웃 클릭 (signOut 미완료, 로그아웃 진행 중 상태)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      expect(screen.getByRole('button', { name: '로그아웃 중...' })).toBeTruthy()

      // signOut 완료 전에 이전 주문 응답 도착
      await act(async () => {
        orderReq.deferred.resolve({
          data: MOCK_FIXTURES.orders,
          error: null,
          status: 200,
        })
      })

      // [보안 기대 기준] 로그아웃 클릭 이후에는 기존 주문 데이터 및 집계가 화면에 일시 표시되지 않아야 함
      expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
      expect(screen.queryByText('320,000원')).toBeNull()
    })

    it('WEB-17I-2 [완료 이전 - V1.0 HEAD API]: 로그아웃 클릭 직후 signOut 보류 중 도착한 HEAD API 결과가 화면에 표시되지 않아야 한다', async () => {
      const { controller } = await renderAuthenticatedApp()
      navigateToMenu('보안 시험 (HEAD)')

      fireEvent.click(screen.getByRole('button', { name: 'API 연결 시험 실행' }))
      const headBatch = controller.getPendingHeadRequests()
      expect(headBatch).toHaveLength(3)

      const signOutDeferred = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred.promise)

      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      expect(screen.getByRole('button', { name: '로그아웃 중...' })).toBeTruthy()

      await act(async () => {
        headBatch[0].deferred.resolve({ count: 4, error: null, status: 200 })
        headBatch[1].deferred.resolve({ count: 5, error: null, status: 200 })
        headBatch[2].deferred.resolve({ count: 3, error: null, status: 200 })
      })

      // [보안 기대 기준] 로그아웃 클릭 이후에는 이전 API 시험 결과가 일시 표시되지 않아야 함
      expect(screen.queryByText('지정 인증 사용자 기준 일치')).toBeNull()
    })

    it('WEB-17I-3 [완료 이전·이후 상태 구분]: 로그아웃 대기 중과 완료 이후 모두 주문·집계 및 V1.0 결과가 표시되지 않는다', async () => {
      const { controller } = await renderAuthenticatedApp()

      navigateToMenu('주문 상세 조회')
      fireEvent.click(
        within(getDetailPanel('orders')).getByRole('button', { name: '데이터 조회' }),
      )
      const orderReq = controller.getPendingSelectRequests('orders_practice')[0]

      const signOutDeferred = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred.promise)

      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      expect(screen.getByRole('button', { name: '로그아웃 중...' })).toBeTruthy()

      await act(async () => {
        orderReq.deferred.resolve({
          data: MOCK_FIXTURES.orders,
          error: null,
          status: 200,
        })
      })

      // 1. 로그아웃 완료 이전(대기 중): 이전 주문 및 집계 미노출
      expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
      expect(screen.queryByText('320,000원')).toBeNull()
      expect(screen.queryByText('전체 주문 건수')).toBeNull()

      // 2. 로그아웃 완료 이후: 이전 주문·집계 미노출 및 비로그인 접근 제한 화면 유지
      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        signOutDeferred.resolve({ error: null })
      })

      expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
      expect(screen.queryByText('320,000원')).toBeNull()
      expect(screen.queryByText('전체 주문 건수')).toBeNull()
      expect(
        screen.getByText('상세 데이터 조회 화면은 로그인 후 이용할 수 있습니다.'),
      ).toBeTruthy()
    })
  })

  it('WEB-17J: 로그아웃 API 오류 및 예외 발생 시 상태 일관성 유지 및 안전한 재시도 가능', async () => {
    const { controller } = await renderAuthenticatedApp()

    // 1. signOut이 오류 객체를 반환하는 경우
    controller.setSignOutHandler(async () => ({
      error: { message: 'Failed to fetch', code: 'NETWORK' },
    }))

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })

    expect(screen.getByText('로그아웃 실패')).toBeTruthy()
    expect(screen.queryByText('로그아웃 완료')).toBeNull()
    expect(screen.getByText('인증됨 (로그인 상태)')).toBeTruthy()

    // 2. signOut이 예외를 throw하는 경우
    controller.setSignOutHandler(async () => {
      throw new Error('Unexpected network disconnect')
    })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })

    expect(screen.getByText('로그아웃 오류')).toBeTruthy()
    expect(screen.queryByText('로그아웃 완료')).toBeNull()
    expect(screen.getByText('인증됨 (로그인 상태)')).toBeTruthy()

    // 3. 정상 응답으로 전환 후 안전하게 로그아웃 재시도 성공
    controller.setSignOutHandler(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })

    expect(screen.getByText('로그아웃 완료')).toBeTruthy()
    expect(screen.getByText('비로그인 (로그아웃 완료)')).toBeTruthy()
  })

  it('WEB-17K: 로그아웃 요청 진행 중 신규 상세 조회 및 V1.0 HEAD API 시험 요청을 차단한다', async () => {
    const { controller } = await renderAuthenticatedApp()
    navigateToMenu('고객 상세 조회')

    const signOutDeferred = createDeferred()
    controller.setSignOutHandler(() => signOutDeferred.promise)

    // 로그아웃 진행 중 상태 진입
    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    expect(screen.getByRole('button', { name: '로그아웃 중...' })).toBeTruthy()

    const customerQueryButton = within(getDetailPanel('customers')).getByRole(
      'button',
      { name: '데이터 조회' },
    )
    expect(customerQueryButton.disabled).toBe(true)
    fireEvent.click(customerQueryButton)
    expect(controller.getPendingSelectRequests()).toHaveLength(0)

    // 동일 로그아웃 진행 중 상태에서 보안 시험 페이지로 이동해도 HEAD 요청 차단 확인
    navigateToMenu('보안 시험 (HEAD)')
    const headButton = screen.getByRole('button', { name: 'API 연결 시험 실행' })
    expect(headButton.disabled).toBe(true)
    fireEvent.click(headButton)

    expect(controller.getPendingHeadRequests()).toHaveLength(0)
    expect(controller.getPendingSelectRequests()).toHaveLength(0)

    await act(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      signOutDeferred.resolve({ error: null })
    })
  })

  it('WEB-17L (D-04 결함 재현 시험): SIGNED_OUT 이벤트와 handleLogout 완료 순차·중복 발생 시 동작 및 초기화 확인', async () => {
    const { controller } = await renderAuthenticatedApp()
    navigateToMenu('보안 시험 (HEAD)')

    // V1.0 시험 결과 생성 후 로그아웃 시 SIGNED_OUT + handleLogout 완료가 순차 발생하는 상황 재현
    fireEvent.click(screen.getByRole('button', { name: 'API 연결 시험 실행' }))
    const headBatch = controller.getPendingHeadRequests()
    await act(async () => {
      headBatch[0].deferred.resolve({ count: 4, error: null, status: 200 })
      headBatch[1].deferred.resolve({ count: 5, error: null, status: 200 })
      headBatch[2].deferred.resolve({ count: 3, error: null, status: 200 })
    })
    expect(screen.getByText('지정 인증 사용자 기준 일치')).toBeTruthy()

    const signOutDeferred = createDeferred()
    controller.setSignOutHandler(() => signOutDeferred.promise)

    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))

    // 1차 무효화: SIGNED_OUT 이벤트 도착
    await act(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
    })
    expect(screen.getByText('이전 조회 결과 초기화')).toBeTruthy()

    // 2차 무효화: handleLogout() 본문의 signOut() 완료 후 invalidateApiState(true) 재호출
    await act(async () => {
      signOutDeferred.resolve({ error: null })
    })

    // UI상 오류나 결과 잔존 없이 로그아웃 완료 상태 유지 확인
    expect(screen.getByText('로그아웃 완료')).toBeTruthy()
    expect(screen.queryByText('지정 인증 사용자 기준 일치')).toBeNull()

    // 재로그인 후 상세 조회가 정상 작동하는지(세션 버전 state/ref 동기화 유지 여부) 검증
    await act(async () => {
      controller.emitAuthEvent(
        'SIGNED_IN',
        createMockSession(MOCK_USERS.authorized, 'mock-token-relogin'),
      )
    })
    navigateToMenu('고객 상세 조회')
    fireEvent.click(
      within(getDetailPanel('customers')).getByRole('button', { name: '데이터 조회' }),
    )
    const afterReloginReq = controller.getPendingSelectRequests('customers_practice')
    expect(afterReloginReq).toHaveLength(1)
  })

  describe('WEB-17S (D-01 결함 재현 시험): React StrictMode에서 getSession과 INITIAL_SESSION 완료 순서 제어', () => {
    it('WEB-17S-1 [INITIAL_SESSION 먼저 → getSession 나중]: StrictMode에서 상세 조회가 정상 동작해야 한다', async () => {
      const controller = getController()
      const authSession = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-strict-1',
      )
      const getSessionDeferred1 = createDeferred()
      const getSessionDeferred2 = createDeferred()
      let callCount = 0

      controller.setGetSessionHandler(() => {
        callCount += 1
        return callCount === 1
          ? getSessionDeferred1.promise
          : getSessionDeferred2.promise
      })

      render(
        <StrictMode>
          <App />
        </StrictMode>,
      )

      // 1. INITIAL_SESSION 먼저 발행
      await act(async () => {
        controller.emitAuthEvent('INITIAL_SESSION', authSession)
      })

      // 2. getSession 나중에 완료
      await act(async () => {
        getSessionDeferred1.resolve({ data: { session: authSession }, error: null })
        getSessionDeferred2.resolve({ data: { session: authSession }, error: null })
      })

      navigateToMenu('고객 상세 조회')
      const customerPanel = getDetailPanel('customers')
      fireEvent.click(
        within(customerPanel).getByRole('button', { name: '데이터 조회' }),
      )

      const requests = controller.getPendingSelectRequests('customers_practice')
      expect(requests).toHaveLength(1)

      await act(async () => {
        requests[0].deferred.resolve({
          data: MOCK_FIXTURES.customers,
          error: null,
          status: 200,
        })
      })

      expect(within(customerPanel).getByText('[MOCK] 김시험')).toBeTruthy()
    })

    it('WEB-17S-2 [getSession 먼저 → INITIAL_SESSION 나중]: StrictMode에서 상세 조회가 무응답 없이 정상 동작해야 한다', async () => {
      const controller = getController()
      const authSession = createMockSession(
        MOCK_USERS.authorized,
        'mock-token-strict-2',
      )
      const getSessionDeferred1 = createDeferred()
      const getSessionDeferred2 = createDeferred()
      let callCount = 0

      controller.setGetSessionHandler(() => {
        callCount += 1
        return callCount === 1
          ? getSessionDeferred1.promise
          : getSessionDeferred2.promise
      })

      render(
        <StrictMode>
          <App />
        </StrictMode>,
      )

      // 1. getSession 먼저 완료 (StrictMode 2회차 마운트 응답이 먼저 도착)
      await act(async () => {
        getSessionDeferred1.resolve({ data: { session: authSession }, error: null })
        getSessionDeferred2.resolve({ data: { session: authSession }, error: null })
      })

      // 2. INITIAL_SESSION 나중에 발행
      await act(async () => {
        controller.emitAuthEvent('INITIAL_SESSION', authSession)
      })

      navigateToMenu('고객 상세 조회')
      const customerPanel = getDetailPanel('customers')
      fireEvent.click(
        within(customerPanel).getByRole('button', { name: '데이터 조회' }),
      )

      // [기능 기대 기준] 버튼 클릭 시 고객 조회 API가 1회 호출되고 데이터가 표시되어야 함
      const requests = controller.getPendingSelectRequests('customers_practice')
      expect(requests).toHaveLength(1)

      await act(async () => {
        requests[0].deferred.resolve({
          data: MOCK_FIXTURES.customers,
          error: null,
          status: 200,
        })
      })

      expect(within(customerPanel).getByText('[MOCK] 김시험')).toBeTruthy()
    })
  })

  it('SR-03 보조 검증: 동일 사용자 TOKEN_REFRESHED 이벤트 시 기존 조회 데이터가 유지되고 재조회가 발생하지 않는다', async () => {
    const { controller } = await renderAuthenticatedApp()
    navigateToMenu('고객 상세 조회')

    const customerPanel = getDetailPanel('customers')
    fireEvent.click(within(customerPanel).getByRole('button', { name: '데이터 조회' }))

    const req = controller.getPendingSelectRequests('customers_practice')[0]
    await act(async () => {
      req.deferred.resolve({
        data: MOCK_FIXTURES.customers,
        error: null,
        status: 200,
      })
    })
    expect(within(customerPanel).getByText('[MOCK] 김시험')).toBeTruthy()

    // 동일 사용자 TOKEN_REFRESHED 발행
    await act(async () => {
      controller.emitAuthEvent(
        'TOKEN_REFRESHED',
        createMockSession(MOCK_USERS.authorized, 'mock-token-refreshed'),
      )
    })

    // 기존 조회 데이터 유지 및 추가 API 요청 없음 확인
    expect(within(getDetailPanel('customers')).getByText('[MOCK] 김시험')).toBeTruthy()
    expect(controller.getPendingSelectRequests('customers_practice')).toHaveLength(1)
  })

  it('WEB-17M: StrictMode 이전 Effect에서 시작된 지연 getSession 응답이 최신 인증 상태를 덮어쓰지 않는다 (isEffectActive 독립 입증)', async () => {
    const controller = getController()
    const staleAuthSession = createMockSession(
      MOCK_USERS.authorized,
      'mock-token-stale-effect1',
    )
    const activeUnauthSession = createMockSession(
      MOCK_USERS.unauthorized,
      'mock-token-active-effect2',
    )

    const effect1GetSession = createDeferred()
    const effect2GetSession = createDeferred()
    let getSessionCalls = 0

    controller.setGetSessionHandler(() => {
      getSessionCalls += 1
      return getSessionCalls === 1
        ? effect1GetSession.promise
        : effect2GetSession.promise
    })

    render(
      <StrictMode>
        <App />
      </StrictMode>,
    )

    expect(getSessionCalls).toBe(2)

    // 2차 활성 Effect의 getSession만 먼저 확정 (onAuthStateChange 미발행 → authStateEpochRef는 0 유지)
    await act(async () => {
      effect2GetSession.resolve({
        data: { session: activeUnauthSession },
        error: null,
      })
    })

    expect(
      screen.getAllByText(MOCK_USERS.unauthorized.email).length,
    ).toBeGreaterThan(0)

    // 1차 정리된 Effect의 오래된 getSession(authorized) 지연 도착 → isEffectActive=false로 차단되어야 함
    await act(async () => {
      effect1GetSession.resolve({
        data: { session: staleAuthSession },
        error: null,
      })
    })

    expect(
      screen.getAllByText(MOCK_USERS.unauthorized.email).length,
    ).toBeGreaterThan(0)
    expect(screen.queryByText(MOCK_USERS.authorized.email)).toBeNull()

    // 최신 활성 세션으로 상세 조회가 정상 동작함을 확인
    navigateToMenu('고객 상세 조회')
    fireEvent.click(
      within(getDetailPanel('customers')).getByRole('button', { name: '데이터 조회' }),
    )
    expect(controller.getPendingSelectRequests('customers_practice')).toHaveLength(1)
  })

  describe('WEB-17N: 로그아웃 처리 대기 중 이전 고객·상품 조회 성공 응답 독립 차단', () => {
    it('WEB-17N-1 [고객 독립 시험]: 로그아웃 대기 중 도착한 고객 조회 응답이 화면에 표시되지 않는다', async () => {
      const { controller } = await renderAuthenticatedApp()
      navigateToMenu('고객 상세 조회')

      const customerPanel = getDetailPanel('customers')
      fireEvent.click(
        within(customerPanel).getByRole('button', { name: '데이터 조회' }),
      )

      const pending = controller.getPendingSelectRequests('customers_practice')
      expect(pending).toHaveLength(1)

      const signOutDeferred = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred.promise)

      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      expect(screen.getByRole('button', { name: '로그아웃 중...' })).toBeTruthy()

      await act(async () => {
        pending[0].deferred.resolve({
          data: MOCK_FIXTURES.customers,
          error: null,
          status: 200,
        })
      })

      // 대기 중 미노출 확인
      expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
      expect(screen.queryByText('mock-c1@test.invalid')).toBeNull()

      // 완료 후에도 미노출 확인
      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        signOutDeferred.resolve({ error: null })
      })

      expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
      expect(
        screen.getByText('상세 데이터 조회 화면은 로그인 후 이용할 수 있습니다.'),
      ).toBeTruthy()
    })

    it('WEB-17N-2 [상품 독립 시험]: 로그아웃 대기 중 도착한 상품 조회 응답이 화면에 표시되지 않는다', async () => {
      const { controller } = await renderAuthenticatedApp()

      navigateToMenu('상품 상세 조회')
      const productPanel = getDetailPanel('products')
      fireEvent.click(
        within(productPanel).getByRole('button', { name: '데이터 조회' }),
      )

      const pending = controller.getPendingSelectRequests('products_practice')
      expect(pending).toHaveLength(1)

      const signOutDeferred = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred.promise)

      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      expect(screen.getByRole('button', { name: '로그아웃 중...' })).toBeTruthy()

      await act(async () => {
        pending[0].deferred.resolve({
          data: MOCK_FIXTURES.products,
          error: null,
          status: 200,
        })
      })

      // 대기 중 미노출 확인
      expect(screen.queryByText('[MOCK] 보안테스트키보드')).toBeNull()
      expect(screen.queryByText('55,000원')).toBeNull()

      // 완료 후에도 미노출 확인
      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        signOutDeferred.resolve({ error: null })
      })

      expect(screen.queryByText('[MOCK] 보안테스트키보드')).toBeNull()
      expect(
        screen.getByText('상세 데이터 조회 화면은 로그인 후 이용할 수 있습니다.'),
      ).toBeTruthy()
    })
  })

  it('WEB-17O: 로그아웃 실패 이후 로컬 인증 상태가 유지된 경우 정상 데이터 재조회 및 로그아웃 재시도가 가능하다', async () => {
    const { controller } = await renderAuthenticatedApp()
    navigateToMenu('고객 상세 조회')

    // 1. 최초 고객 데이터 조회 완료
    fireEvent.click(
      within(getDetailPanel('customers')).getByRole('button', { name: '데이터 조회' }),
    )
    await act(async () => {
      controller
        .getPendingSelectRequests('customers_practice')[0]
        .deferred.resolve({
          data: MOCK_FIXTURES.customers,
          error: null,
          status: 200,
        })
    })
    expect(screen.getByText('[MOCK] 김시험')).toBeTruthy()

    // 2. 로그아웃 실패 (로컬 getSession은 여전히 기존 세션 유지 반환)
    controller.setSignOutHandler(async () => ({
      error: { message: 'Failed to fetch', code: 'NETWORK' },
    }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })

    expect(screen.getByText('로그아웃 실패')).toBeTruthy()
    // 선제 무효화로 기존 데이터는 제거되어 최초 조회 전 상태
    expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
    navigateToMenu('홈 (인증)')
    expect(screen.getByText('인증됨 (로그인 상태)')).toBeTruthy()
    navigateToMenu('고객 상세 조회')

    // 3. 실패 이후 정상 데이터 재조회 가능 검증
    fireEvent.click(
      within(getDetailPanel('customers')).getByRole('button', { name: '데이터 조회' }),
    )
    const afterFailureReqs =
      controller.getPendingSelectRequests('customers_practice')
    expect(afterFailureReqs).toHaveLength(2)

    await act(async () => {
      afterFailureReqs[1].deferred.resolve({
        data: MOCK_FIXTURES.customersLatest,
        error: null,
        status: 200,
      })
    })
    expect(screen.getByText('[MOCK] 최신응답고객')).toBeTruthy()

    // 4. 로그아웃 재시도 성공 검증
    controller.setSignOutHandler(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })

    expect(screen.getByText('로그아웃 완료')).toBeTruthy()
    expect(screen.queryByText('[MOCK] 최신응답고객')).toBeNull()
  })

  it('WEB-17P: 로그아웃 진행 중 동일 사용자 TOKEN_REFRESHED 이벤트가 발생해도 이전 데이터 및 주문 집계가 복원되지 않는다', async () => {
    const { controller } = await renderAuthenticatedApp()

    // 1. 주문 데이터 및 집계 조회 완료
    navigateToMenu('주문 상세 조회')
    fireEvent.click(
      within(getDetailPanel('orders')).getByRole('button', { name: '데이터 조회' }),
    )
    await act(async () => {
      controller
        .getPendingSelectRequests('orders_practice')[0]
        .deferred.resolve({
          data: MOCK_FIXTURES.orders,
          error: null,
          status: 200,
        })
    })
    expect(screen.getByText('320,000원')).toBeTruthy()
    expect(screen.getByText('전체 주문 건수')).toBeTruthy()

    // 2. 로그아웃 시작 (signOut 보류) → 즉시 데이터·집계 제거 확인
    const signOutDeferred = createDeferred()
    controller.setSignOutHandler(() => signOutDeferred.promise)
    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))

    expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
    expect(screen.queryByText('320,000원')).toBeNull()
    expect(screen.queryByText('전체 주문 건수')).toBeNull()

    // 3. 로그아웃 대기 중 동일 사용자 TOKEN_REFRESHED 발행
    await act(async () => {
      controller.emitAuthEvent(
        'TOKEN_REFRESHED',
        createMockSession(MOCK_USERS.authorized, 'mock-token-refreshed-during-logout'),
      )
    })

    // 이전 주문 데이터 및 집계 미복원 + 추가 주문 조회 없음 확인
    expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
    expect(screen.queryByText('320,000원')).toBeNull()
    expect(screen.queryByText('전체 주문 건수')).toBeNull()
    expect(controller.getPendingSelectRequests('orders_practice')).toHaveLength(1)

    await act(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      signOutDeferred.resolve({ error: null })
    })
  })

  it('WEB-17Q: 동일 로그아웃 작업에서 SIGNED_OUT과 handleLogout 완료 중복 시 불필요한 재초기화 없음 및 외부 탭 SIGNED_OUT 정상 동작', async () => {
    const { controller } = await renderAuthenticatedApp()

    // 1. V1.0 시험 완료 후 로그아웃 시작 시점 선제 무효화 + SIGNED_OUT/handleLogout 순차 완료 검증
    navigateToMenu('보안 시험 (HEAD)')
    fireEvent.click(screen.getByRole('button', { name: 'API 연결 시험 실행' }))
    const headBatch = controller.getPendingHeadRequests()
    await act(async () => {
      headBatch[0].deferred.resolve({ count: 4, error: null, status: 200 })
      headBatch[1].deferred.resolve({ count: 5, error: null, status: 200 })
      headBatch[2].deferred.resolve({ count: 3, error: null, status: 200 })
    })
    expect(screen.getByText('지정 인증 사용자 기준 일치')).toBeTruthy()

    const signOutDeferredHead = createDeferred()
    controller.setSignOutHandler(() => signOutDeferredHead.promise)

    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    expect(screen.getByText('이전 조회 결과 초기화')).toBeTruthy()
    expect(screen.queryByText('지정 인증 사용자 기준 일치')).toBeNull()

    await act(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
    })
    await act(async () => {
      signOutDeferredHead.resolve({ error: null })
    })
    expect(screen.getByText('로그아웃 완료')).toBeTruthy()

    // 2. 재로그인 후 고객 상세 페이지에서 로그아웃 시작 시점에 선제 1회 리마운트·초기화 발생 검증
    await act(async () => {
      controller.emitAuthEvent(
        'SIGNED_IN',
        createMockSession(MOCK_USERS.authorized, 'mock-token-relogin-q-panel'),
      )
    })
    navigateToMenu('고객 상세 조회')
    const panelBeforeLogout = getDetailPanel('customers')
    const signOutDeferred = createDeferred()
    controller.setSignOutHandler(() => signOutDeferred.promise)

    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    const panelDuringLogout = getDetailPanel('customers')
    expect(panelDuringLogout).not.toBe(panelBeforeLogout)

    // 3. SIGNED_OUT 도착 후 handleLogout 완료 순차 발생
    await act(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
    })
    await act(async () => {
      signOutDeferred.resolve({ error: null })
    })
    expect(screen.getByText('로그아웃 완료')).toBeTruthy()

    // 4. 재로그인 후 고객 조회 완료 상태에서 외부 탭 SIGNED_OUT 단독 발생 시 정상 초기화 확인
    await act(async () => {
      controller.emitAuthEvent(
        'SIGNED_IN',
        createMockSession(MOCK_USERS.authorized, 'mock-token-relogin-q'),
      )
    })
    fireEvent.click(
      within(getDetailPanel('customers')).getByRole('button', { name: '데이터 조회' }),
    )
    await act(async () => {
      controller
        .getPendingSelectRequests('customers_practice')[0]
        .deferred.resolve({
          data: MOCK_FIXTURES.customers,
          error: null,
          status: 200,
        })
    })
    expect(screen.getByText('[MOCK] 김시험')).toBeTruthy()

    await act(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
    })
    expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
    expect(
      screen.getByText('상세 데이터 조회 화면은 로그인 후 이용할 수 있습니다.'),
    ).toBeTruthy()
  })

  describe('WEB-17R: 로그아웃 처리 대기 중 이전 HTTP 오류 및 네트워크 예외 독립 차단', () => {
    it('WEB-17R-1 [고객 오류 독립 시험]: 로그아웃 대기 중 도착한 고객 HTTP 500 오류가 화면에 표시되지 않는다', async () => {
      const { controller } = await renderAuthenticatedApp()
      navigateToMenu('고객 상세 조회')

      fireEvent.click(
        within(getDetailPanel('customers')).getByRole('button', { name: '데이터 조회' }),
      )
      const pending = controller.getPendingSelectRequests('customers_practice')
      expect(pending).toHaveLength(1)

      const signOutDeferred = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred.promise)

      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))

      await act(async () => {
        pending[0].deferred.resolve({
          data: null,
          error: { message: 'Internal Server Error', code: '500' },
          status: 500,
        })
      })

      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.queryByText('API 조회 실패')).toBeNull()

      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        signOutDeferred.resolve({ error: null })
      })

      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('WEB-17R-2 [상품 예외 독립 시험]: 로그아웃 대기 중 도착한 상품 네트워크 예외가 화면에 표시되지 않는다', async () => {
      const { controller } = await renderAuthenticatedApp()

      navigateToMenu('상품 상세 조회')
      fireEvent.click(
        within(getDetailPanel('products')).getByRole('button', { name: '데이터 조회' }),
      )
      const pending = controller.getPendingSelectRequests('products_practice')
      expect(pending).toHaveLength(1)

      const signOutDeferred = createDeferred()
      controller.setSignOutHandler(() => signOutDeferred.promise)

      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))

      await act(async () => {
        pending[0].deferred.reject(new TypeError('Failed to fetch'))
      })

      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.queryByText('API 조회 실패')).toBeNull()

      await act(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        signOutDeferred.resolve({ error: null })
      })

      expect(screen.queryByRole('alert')).toBeNull()
    })
  })

  it('WEB-17T: 활성 Effect의 getSession 보류 중 새로운 인증 이벤트 선행 후 이전 getSession 및 지연 INITIAL_SESSION 응답이 무시된다 (authStateEpochRef 독립 입증)', async () => {
    const controller = getController()
    const staleAuthSession = createMockSession(
      MOCK_USERS.authorized,
      'mock-token-stale-init',
    )
    const newerUnauthSession = createMockSession(
      MOCK_USERS.unauthorized,
      'mock-token-newer-signedin',
    )

    const currentGetSession = createDeferred()
    controller.setGetSessionHandler(() => currentGetSession.promise)

    // 단일 활성 Effect로 마운트 (isEffectActive=true, isMountedRef=true 상태 유지)
    render(<App />)

    // 1. 동일 활성 Effect 내에서 새로운 인증 이벤트(SIGNED_IN) 먼저 발생
    await act(async () => {
      controller.emitAuthEvent('SIGNED_IN', newerUnauthSession)
    })

    expect(
      screen.getAllByText(MOCK_USERS.unauthorized.email).length,
    ).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: '로그아웃' }).disabled).toBe(false)

    // 2. 보류 중이던 오래된 getSession(authorized) 도착 → authStateEpochRef 불일치로 차단
    await act(async () => {
      currentGetSession.resolve({
        data: { session: staleAuthSession },
        error: null,
      })
    })

    // 3. 뒤늦게 도착한 지연 INITIAL_SESSION(authorized) 역시 최신 인증 상태를 덮어쓰지 않음 (FC-04)
    await act(async () => {
      controller.emitAuthEvent('INITIAL_SESSION', staleAuthSession)
    })

    expect(
      screen.getAllByText(MOCK_USERS.unauthorized.email).length,
    ).toBeGreaterThan(0)
    expect(screen.queryByText(MOCK_USERS.authorized.email)).toBeNull()

    // 4. 최신 세션으로 상세 조회가 정상 작동함
    navigateToMenu('고객 상세 조회')
    fireEvent.click(
      within(getDetailPanel('customers')).getByRole('button', { name: '데이터 조회' }),
    )
    const reqs = controller.getPendingSelectRequests('customers_practice')
    expect(reqs).toHaveLength(1)
    await act(async () => {
      reqs[0].deferred.resolve({ data: [], error: null, status: 200 })
    })
    expect(within(getDetailPanel('customers')).getByText('조회 결과 없음')).toBeTruthy()
  })

  it('WEB-17U: signOut 대기 중 외부 SIGNED_OUT 발생 후 기존 signOut이 오류 또는 예외를 반환해도 이전 로그인 세션이 복원되지 않는다', async () => {
    const { controller } = await renderAuthenticatedApp()

    // 케이스 1: signOut 오류 반환
    const signOutDeferred1 = createDeferred()
    controller.setSignOutHandler(() => signOutDeferred1.promise)

    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))

    // 대기 중 외부 SIGNED_OUT 먼저 도착
    await act(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
    })
    expect(screen.getByText('비로그인 (로그아웃 완료)')).toBeTruthy()

    // 이후 기존 signOut 요청이 오류 반환
    await act(async () => {
      signOutDeferred1.resolve({
        error: { message: 'Failed to fetch', code: 'NETWORK' },
      })
    })

    expect(screen.getByText('비로그인 (로그아웃 완료)')).toBeTruthy()
    expect(screen.queryByText('인증됨 (로그인 상태)')).toBeNull()
    expect(screen.queryByText(MOCK_USERS.authorized.email)).toBeNull()
    expect(screen.queryByText('로그아웃 실패')).toBeNull()

    // 케이스 2: 재로그인 후 signOut 대기 중 외부 SIGNED_OUT → signOut 예외 throw
    await act(async () => {
      controller.emitAuthEvent(
        'SIGNED_IN',
        createMockSession(MOCK_USERS.authorized, 'mock-token-u2'),
      )
    })
    const signOutDeferred2 = createDeferred()
    controller.setSignOutHandler(() => signOutDeferred2.promise)

    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    await act(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
    })
    await act(async () => {
      signOutDeferred2.reject(new Error('Network dropped'))
    })

    expect(screen.getByText('비로그인 (로그아웃 완료)')).toBeTruthy()
    expect(screen.queryByText('인증됨 (로그인 상태)')).toBeNull()
    expect(screen.queryByText('로그아웃 오류')).toBeNull()
  })

  it('WEB-17V [방어적 모의 시험]: 사용자 A 로그아웃 보류 중 사용자 B 인증 확정 후 A의 오래된 signOut 완료 및 finally가 B의 상태를 훼손하지 않는다', async () => {
    const { controller } = await renderAuthenticatedApp()

    const signOutDeferredA = createDeferred()
    controller.setSignOutHandler(() => signOutDeferredA.promise)

    // 1. 사용자 A 로그아웃 시작 (보류)
    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    expect(screen.getByRole('button', { name: '로그아웃 중...' })).toBeTruthy()

    // 2. 대기 중 사용자 B 인증 이벤트 확정
    await act(async () => {
      controller.emitAuthEvent(
        'SIGNED_IN',
        createMockSession(MOCK_USERS.unauthorized, 'mock-token-user-b'),
      )
    })

    expect(
      screen.getAllByText(MOCK_USERS.unauthorized.email).length,
    ).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: '로그아웃' }).disabled).toBe(false)

    // 3. 사용자 A의 오래된 signOut 완료 응답 도착 → activeLogoutOpIdRef 불일치로 차단
    await act(async () => {
      signOutDeferredA.resolve({ error: null })
    })

    expect(
      screen.getAllByText(MOCK_USERS.unauthorized.email).length,
    ).toBeGreaterThan(0)
    expect(screen.getByText('인증됨 (로그인 상태)')).toBeTruthy()
    expect(screen.queryByText('로그아웃 완료')).toBeNull()
    expect(screen.getByRole('button', { name: '로그아웃' }).disabled).toBe(false)

    // 4. 사용자 B로 상세 조회 정상 실행 가능
    navigateToMenu('고객 상세 조회')
    fireEvent.click(
      within(getDetailPanel('customers')).getByRole('button', { name: '데이터 조회' }),
    )
    expect(controller.getPendingSelectRequests('customers_practice')).toHaveLength(1)
  })

  it('WEB-17W: 로그아웃 완료 전후 지연·중복 SIGNED_OUT 이벤트 처리 및 외부 탭 정상 로그아웃 동작 검증', async () => {
    const { controller } = await renderAuthenticatedApp()

    // 1. 앱 내 정상 로그아웃 완료
    controller.setSignOutHandler(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      return { error: null }
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })
    expect(screen.getByText('로그아웃 완료')).toBeTruthy()

    // 2. 로그아웃 완료 이후 지연·중복 SIGNED_OUT 연속 도착 → 비로그인 상태 유지 및 이상 없음
    await act(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
      controller.emitAuthEvent('SIGNED_OUT', null)
    })
    expect(screen.getByText('비로그인 (로그아웃 완료)')).toBeTruthy()
    navigateToMenu('고객 상세 조회')
    expect(
      screen.getByText('상세 데이터 조회 화면은 로그인 후 이용할 수 있습니다.'),
    ).toBeTruthy()

    // 3. 재로그인 후 조회 완료 상태에서 외부 탭 SIGNED_OUT 발생 시 정상 무효화 확인
    await act(async () => {
      controller.emitAuthEvent(
        'SIGNED_IN',
        createMockSession(MOCK_USERS.authorized, 'mock-token-w-relogin'),
      )
    })
    fireEvent.click(
      within(getDetailPanel('customers')).getByRole('button', { name: '데이터 조회' }),
    )
    await act(async () => {
      controller
        .getPendingSelectRequests('customers_practice')[0]
        .deferred.resolve({
          data: MOCK_FIXTURES.customers,
          error: null,
          status: 200,
        })
    })
    expect(screen.getByText('[MOCK] 김시험')).toBeTruthy()

    await act(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
    })
    expect(screen.queryByText('[MOCK] 김시험')).toBeNull()
    navigateToMenu('홈 (인증)')
    expect(screen.getByText('비로그인 (로그아웃 완료)')).toBeTruthy()
  })

  describe('WEB-17X (FC-01): 로그아웃 실패 후 로컬 세션 재확인 3개 분기 검증', () => {
    it('WEB-17X-1: 재확인 결과 다른 사용자 로컬 세션이 반환되면 최신 계정으로 일관 전환한다', async () => {
      const { controller } = await renderAuthenticatedApp()

      controller.setSignOutHandler(async () => ({
        error: { message: 'Failed to fetch', code: 'NETWORK' },
      }))
      controller.setGetSessionHandler(async () => ({
        data: {
          session: createMockSession(
            MOCK_USERS.unauthorized,
            'mock-token-recheck-user-b',
          ),
        },
        error: null,
      }))

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })

      expect(
        screen.getAllByText(MOCK_USERS.unauthorized.email).length,
      ).toBeGreaterThan(0)
      expect(screen.getByText('인증 계정 변경 확인')).toBeTruthy()

      // 새 계정 상태로 상세 조회 정상 실행 가능
      navigateToMenu('고객 상세 조회')
      fireEvent.click(
        within(getDetailPanel('customers')).getByRole('button', { name: '데이터 조회' }),
      )
      expect(controller.getPendingSelectRequests('customers_practice')).toHaveLength(1)
    })

    it('WEB-17X-2: 재확인 결과 로컬 세션이 null이면 비로그인 상태로 동기화한다', async () => {
      const { controller } = await renderAuthenticatedApp()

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

      expect(screen.getByText('로컬 세션 종료 확인')).toBeTruthy()
      expect(screen.getByText('비로그인 (로그아웃 완료)')).toBeTruthy()
      navigateToMenu('고객 상세 조회')
      expect(
        screen.getByText('상세 데이터 조회 화면은 로그인 후 이용할 수 있습니다.'),
      ).toBeTruthy()
    })

    it('WEB-17X-3: 재확인 getSession도 실패하면 인증 불확실 상태로 상세 조회를 제한하고 로그아웃 재시도를 허용한다', async () => {
      const { controller } = await renderAuthenticatedApp()
      navigateToMenu('고객 상세 조회')

      controller.setSignOutHandler(async () => ({
        error: { message: 'Failed to fetch', code: 'NETWORK' },
      }))
      controller.setGetSessionHandler(async () => {
        throw new Error('Storage read failed')
      })

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      })

      expect(screen.getByText('로그아웃 실패')).toBeTruthy()
      expect(
        screen.getByText(
          '로컬 인증 상태를 확인할 수 없어 상세 데이터 조회를 일시 제한했습니다.',
        ),
      ).toBeTruthy()
      expect(screen.queryByRole('tab', { name: /고객 상세 조회/ })).toBeNull()
      expect(document.getElementById('customers-page-title')).toBeNull()
      expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()

      // 로그아웃 버튼은 재시도 가능하며 성공 시 정상 비로그인 복구
      const logoutBtn = screen.getByRole('button', { name: '로그아웃' })
      expect(logoutBtn.disabled).toBe(false)

      controller.setSignOutHandler(async () => {
        controller.emitAuthEvent('SIGNED_OUT', null)
        return { error: null }
      })
      await act(async () => {
        fireEvent.click(logoutBtn)
      })
      expect(screen.getByText('로그아웃 완료')).toBeTruthy()
    })
  })

  it('WEB-17Y (FC-03): 로그아웃 실패 후 세션 재확인 중 TOKEN_REFRESHED 도착 시 최신 상태 유지 및 로그아웃 진행 상태 고착 방지', async () => {
    const { controller } = await renderAuthenticatedApp()

    const recheckDeferred = createDeferred()
    controller.setSignOutHandler(async () => ({
      error: { message: 'Failed to fetch', code: 'NETWORK' },
    }))
    controller.setGetSessionHandler(() => recheckDeferred.promise)

    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))

    // signOut이 microtask로 실패하고 getSession 재확인 대기 상태로 진입한 뒤 TOKEN_REFRESHED 도착
    await act(async () => {
      await Promise.resolve()
      controller.emitAuthEvent(
        'TOKEN_REFRESHED',
        createMockSession(MOCK_USERS.authorized, 'mock-token-refresh-during-recheck'),
      )
    })

    // 재확인 응답이 뒤늦게 null(오래된 값)로 도착해도 authStateEpochRef 불일치로 덮어쓰지 않음
    await act(async () => {
      recheckDeferred.resolve({ data: { session: null }, error: null })
    })

    expect(screen.getByText('인증됨 (로그인 상태)')).toBeTruthy()
    expect(screen.getByText('로그아웃 실패')).toBeTruthy()
    expect(screen.getByRole('button', { name: '로그아웃' }).disabled).toBe(false)
  })

  it('WEB-17Z (FC-02 / FC-05): 동일 사용자 신규 로그인 세션 구분 및 동일 틱 로그아웃 이중 호출 동기 차단', async () => {
    const { controller } = await renderAuthenticatedApp()

    // 1. 동일 틱 내 로그아웃 버튼 2회 동기 호출 → isSigningOutRef 가드로 signOut 1회만 호출
    const signOutDeferred = createDeferred()
    controller.setSignOutHandler(() => signOutDeferred.promise)

    const logoutBtn = screen.getByRole('button', { name: '로그아웃' })
    await act(async () => {
      logoutBtn.click()
      logoutBtn.click()
    })
    expect(controller.mocks.signOut).toHaveBeenCalledTimes(1)

    // 2. 로그아웃 보류 중 동일 사용자의 신규 로그인 세션(새 토큰 SIGNED_IN) 도착 → 이전 로그아웃 무효화 및 새 세션 보호
    await act(async () => {
      controller.emitAuthEvent(
        'SIGNED_IN',
        createMockSession(MOCK_USERS.authorized, 'mock-token-brand-new-session'),
      )
    })
    expect(screen.getByRole('button', { name: '로그아웃' }).disabled).toBe(false)

    // 이전 로그아웃 완료가 뒤늦게 도착해도 새 세션이 로그아웃되지 않아야 함
    await act(async () => {
      signOutDeferred.resolve({ error: null })
    })
    expect(screen.getByText('인증됨 (로그인 상태)')).toBeTruthy()
    expect(screen.queryByText('로그아웃 완료')).toBeNull()

    // 3. 새 세션에서 고객 조회 완료 후 동일 세션의 반복 SIGNED_IN 통지 시 기존 데이터 유지 확인
    navigateToMenu('고객 상세 조회')
    fireEvent.click(
      within(getDetailPanel('customers')).getByRole('button', { name: '데이터 조회' }),
    )
    await act(async () => {
      controller
        .getPendingSelectRequests('customers_practice')[0]
        .deferred.resolve({
          data: MOCK_FIXTURES.customers,
          error: null,
          status: 200,
        })
    })
    expect(screen.getByText('[MOCK] 김시험')).toBeTruthy()

    await act(async () => {
      controller.emitAuthEvent(
        'SIGNED_IN',
        createMockSession(MOCK_USERS.authorized, 'mock-token-brand-new-session'),
      )
    })
    expect(screen.getByText('[MOCK] 김시험')).toBeTruthy()
  })
})
