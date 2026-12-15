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
import CustomerList from '../src/components/CustomerList'
import ProductList from '../src/components/ProductList'
import OrderList from '../src/components/OrderList'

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
 * 객체와 배열을 재귀적으로 동결한다. (깊은 불변성 검증용)
 *
 * @template T
 * @param {T} value
 * @returns {T}
 */
function deepFreeze(value) {
  if (value === null || typeof value !== 'object') {
    return value
  }
  for (const key of Object.keys(value)) {
    deepFreeze(value[key])
  }
  return Object.freeze(value)
}

/**
 * 깊은 복사 스냅샷을 반환한다.
 *
 * @template T
 * @param {T} value
 * @returns {T}
 */
function cloneSnapshot(value) {
  return structuredClone(value)
}

/**
 * 지정 세션과 초기 Hash 경로로 실제 App을 렌더링하고 초기 세션 확인 종료를 대기한다.
 *
 * @param {object} session
 * @param {string} [initialHash='#/customers']
 */
async function renderAuthenticatedApp(session, initialHash = '#/customers') {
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
 * 상단 주요 페이지 메뉴 링크를 클릭해 라우트를 전환한다.
 *
 * @param {'홈 (인증)' | '고객 상세 조회' | '상품 상세 조회' | '주문 상세 조회' | '보안 시험 (HEAD)'} linkLabel
 */
function navigateToMenu(linkLabel) {
  const nav = screen.getByRole('navigation', { name: '주요 페이지 메뉴' })
  fireEvent.click(within(nav).getByRole('link', { name: linkLabel }))
}

/**
 * 현재 화면의 "데이터 조회" 버튼을 클릭하고 대상 테이블의 최신 SELECT 요청을 완료한다.
 *
 * @param {'customers_practice' | 'products_practice' | 'orders_practice'} tableName
 * @param {Array<object>} rows
 */
async function fetchTableAndResolve(tableName, rows) {
  const controller = getController()
  const before = controller.getPendingSelectRequests(tableName).length
  fireEvent.click(screen.getByRole('button', { name: '데이터 조회' }))
  const pending = controller.getPendingSelectRequests(tableName)
  expect(pending).toHaveLength(before + 1)
  await act(async () => {
    pending[pending.length - 1].deferred.resolve({ data: rows, error: null })
  })
}

/**
 * Storage 전체 키-값 스냅샷 객체를 반환한다.
 *
 * @param {Storage} storage
 * @returns {Record<string, string | null>}
 */
function snapshotStorage(storage) {
  const snap = {}
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i)
    snap[key] = storage.getItem(key)
  }
  return snap
}

const SEC_CUSTOMERS = deepFreeze([
  {
    id: 9101,
    name: '[MOCK] 김보안합성',
    email: 'sec-alpha@test.invalid',
    city: '서울',
    age: 33,
    created_at: '2026-01-10T01:00:00Z',
  },
  {
    id: 9102,
    name: '[MOCK] 박일반합성',
    email: 'sec-beta@test.invalid',
    city: '부산',
    age: 24,
    created_at: '2026-01-11T01:00:00Z',
  },
])

const SEC_PRODUCTS = deepFreeze([
  {
    id: 9201,
    product_name: 'Alpha 보안키보드',
    price: 55000,
    stock: 10,
    created_at: '2026-01-10T01:00:00Z',
  },
  {
    id: 9202,
    product_name: 'Beta 보안마우스',
    price: 20000,
    stock: 3,
    created_at: '2026-01-11T01:00:00Z',
  },
])

const SEC_ORDERS = deepFreeze([
  {
    id: 9301,
    quantity: 2,
    ordered_at: '2026-01-20T01:00:00Z',
    customer: { name: '[MOCK] 김보안합성' },
    product: { product_name: 'Alpha 보안키보드', price: 55000 },
  },
  {
    id: 9302,
    quantity: 1,
    ordered_at: '2026-01-21T01:00:00Z',
    customer: { name: '[MOCK] 박일반합성' },
    product: { product_name: 'Beta 보안마우스', price: 20000 },
  },
])

describe('V4.0 횡단 인증·세션 보호 시험 (SEC-Q-01 ~ SEC-Q-06)', () => {
  beforeEach(() => {
    getController().reset()
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    window.history.replaceState(null, '', '/#/')
  })

  it('SEC-Q-01: 외부 SIGNED_OUT 및 로컬 로그아웃 완료 시 상세 컴포넌트 언마운트로 이전 검색어·결과가 DOM에 0건 잔류함을 검증한다 [V4-COM-11, RSK-V3-06, RSK-V3-16]', async () => {
    const userA = createMockSession(MOCK_USERS.authorized, 'sec-01-a')
    const { controller, unmount } = await renderAuthenticatedApp(
      userA,
      '#/customers',
    )

    await fetchTableAndResolve('customers_practice', SEC_CUSTOMERS)
    const toolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    fireEvent.change(within(toolbar).getByLabelText('고객 검색'), {
      target: { value: '김보안합성' },
    })
    expect(document.body.textContent).toContain('sec-alpha@test.invalid')

    // 외부 SIGNED_OUT 발행
    await act(async () => {
      controller.emitAuthEvent('SIGNED_OUT', null)
    })

    expect(screen.getByText('비로그인 접근 제한')).not.toBeNull()
    expect(
      screen.queryByRole('region', { name: '고객 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(document.body.textContent).not.toContain('김보안합성')
    expect(document.body.textContent).not.toContain('sec-alpha@test.invalid')
    unmount()

    // 로컬 로그아웃 완료 시 상품 페이지 언마운트 확인
    controller.reset()
    controller.setSignOutHandler(async () => ({ error: null }))
    await renderAuthenticatedApp(userA, '#/products')
    await fetchTableAndResolve('products_practice', SEC_PRODUCTS)
    const prodToolbar = screen.getByRole('region', {
      name: '상품 검색 및 정렬 조건',
    })
    fireEvent.change(within(prodToolbar).getByLabelText('상품명 검색'), {
      target: { value: 'Alpha' },
    })
    expect(document.body.textContent).toContain('Alpha 보안키보드')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })
    await waitFor(() => {
      expect(screen.getByText('비로그인 접근 제한')).not.toBeNull()
    })
    expect(
      screen.queryByRole('region', { name: '상품 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(document.body.textContent).not.toContain('Alpha 보안키보드')
  })

  it('SEC-Q-02: userA -> userB 전환 시 detailResetKey 리마운트로 userA의 검색어·데이터가 userB DOM에 0건 노출됨을 검증한다 [V4-COM-11, RSK-V3-13]', async () => {
    const userA = createMockSession(MOCK_USERS.authorized, 'sec-02-a')
    const userB = createMockSession(MOCK_USERS.unauthorized, 'sec-02-b')
    const { controller } = await renderAuthenticatedApp(userA, '#/customers')

    await fetchTableAndResolve('customers_practice', SEC_CUSTOMERS)
    const toolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    fireEvent.change(within(toolbar).getByLabelText('고객 검색'), {
      target: { value: '김보안합성' },
    })
    expect(document.body.textContent).toContain('sec-alpha@test.invalid')

    await act(async () => {
      controller.emitAuthEvent('SIGNED_IN', userB)
    })

    expect(
      screen.getByText('아직 고객 데이터를 조회하지 않았습니다.'),
    ).not.toBeNull()
    expect(
      screen.queryByRole('region', { name: '고객 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(document.body.textContent).not.toContain('김보안합성')
    expect(document.body.textContent).not.toContain('sec-alpha@test.invalid')
  })

  it('SEC-Q-03A: 4대 전제(동일 userId, sessionVersion 불변, isSessionUncertain=false, detailResetKey 불변) 충족 TOKEN_REFRESHED 시 검색·필터 상태가 유지됨을 검증한다 [V4-COM-11, RV-13B-09, RSK-V3-03]', async () => {
    const userA = createMockSession(MOCK_USERS.authorized, 'sec-03a-v1')
    const userARefreshed = createMockSession(MOCK_USERS.authorized, 'sec-03a-v2')
    const { controller } = await renderAuthenticatedApp(userA, '#/customers')

    await fetchTableAndResolve('customers_practice', SEC_CUSTOMERS)
    const toolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    fireEvent.change(within(toolbar).getByLabelText('고객 검색'), {
      target: { value: '김보안합성' },
    })
    fireEvent.change(within(toolbar).getByLabelText('지역 필터'), {
      target: { value: '서울' },
    })
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 2건 중 1건 표시',
    )

    await act(async () => {
      controller.emitAuthEvent('TOKEN_REFRESHED', userARefreshed)
    })

    const afterToolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    expect(within(afterToolbar).getByLabelText('고객 검색').value).toBe(
      '김보안합성',
    )
    expect(within(afterToolbar).getByLabelText('지역 필터').value).toBe('서울')
    expect(within(afterToolbar).getByRole('status').textContent).toContain(
      '전체 2건 중 1건 표시',
    )
    expect(document.body.textContent).toContain('sec-alpha@test.invalid')
  })

  it('SEC-Q-03B: 4대 전제 미충족(타 사용자 ID 또는 인증 불확실 중 TOKEN_REFRESHED) 시 V3.0 세션 보호 정책에 따라 리마운트/차단이 유지됨을 검증한다 [V4-COM-11, RV-13B-09, RSK-V3-03, RSK-V3-06]', async () => {
    const userA = createMockSession(MOCK_USERS.authorized, 'sec-03b-a')
    const userB = createMockSession(MOCK_USERS.unauthorized, 'sec-03b-b')

    // Case 1: 타 사용자 ID TOKEN_REFRESHED -> 리마운트 초기화
    const { controller, unmount } = await renderAuthenticatedApp(
      userA,
      '#/customers',
    )
    await fetchTableAndResolve('customers_practice', SEC_CUSTOMERS)
    const toolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    fireEvent.change(within(toolbar).getByLabelText('고객 검색'), {
      target: { value: '김보안합성' },
    })

    await act(async () => {
      controller.emitAuthEvent('TOKEN_REFRESHED', userB)
    })
    expect(
      screen.getByText('아직 고객 데이터를 조회하지 않았습니다.'),
    ).not.toBeNull()
    expect(
      screen.queryByRole('region', { name: '고객 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(document.body.textContent).not.toContain('김보안합성')
    unmount()

    // Case 2: 인증 불확실 상태에서 동일 사용자 TOKEN_REFRESHED -> 불확실 배너 차단 유지 (RV-13F1-01)
    controller.reset()
    await renderAuthenticatedApp(userA, '#/products')
    await fetchTableAndResolve('products_practice', SEC_PRODUCTS)

    const prodToolbar = screen.getByRole('region', {
      name: '상품 검색 및 정렬 조건',
    })
    const prodSearchInput = within(prodToolbar).getByLabelText('상품명 검색')
    fireEvent.change(prodSearchInput, { target: { value: 'Alpha' } })
    expect(prodSearchInput.value).toBe('Alpha')
    expect(document.body.textContent).toContain('Alpha 보안키보드')
    expect(document.body.textContent).not.toContain('Beta 보안마우스')

    // 최초 정상 인증 완료 이후 signOut 실패 및 getSession 재확인 실패 설정
    let recheckCallCount = 0
    controller.setSignOutHandler(async () => ({
      error: { message: '모의 로그아웃 실패' },
    }))
    controller.setGetSessionHandler(async () => {
      recheckCallCount += 1
      return {
        data: { session: null },
        error: { message: '모의 세션 재확인 네트워크 오류' },
      }
    })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })
    await waitFor(() => {
      expect(recheckCallCount).toBeGreaterThanOrEqual(1)
      expect(screen.getByText('인증 상태 확인 필요')).not.toBeNull()
    })
    expect(
      screen.queryByRole('region', { name: '상품 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(screen.queryByLabelText('상품명 검색')).toBeNull()
    expect(document.body.textContent).not.toContain('Alpha 보안키보드')

    await act(async () => {
      controller.emitAuthEvent(
        'TOKEN_REFRESHED',
        createMockSession(MOCK_USERS.authorized, 'sec-03b-a2'),
      )
    })
    expect(screen.getByText('인증 상태 확인 필요')).not.toBeNull()
    expect(
      screen.queryByRole('region', { name: '상품 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(screen.queryByLabelText('상품명 검색')).toBeNull()
    expect(document.body.textContent).not.toContain('Alpha 보안키보드')
  })

  it('SEC-Q-04: 인증 불확실(isSessionUncertain) 진입 시 즉시 언마운트되고 getSession 재확인 복구 시 이전 검색 조건이 미복원(idle 시작)됨을 검증한다 [V4-COM-11, RSK-V3-06, RSK-V3-14]', async () => {
    const userA = createMockSession(MOCK_USERS.authorized, 'sec-04-a')
    const { controller } = await renderAuthenticatedApp(userA, '#/customers')

    await fetchTableAndResolve('customers_practice', SEC_CUSTOMERS)
    const toolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    const searchInput = within(toolbar).getByLabelText('고객 검색')
    fireEvent.change(searchInput, {
      target: { value: '김보안합성' },
    })
    expect(searchInput.value).toBe('김보안합성')
    expect(document.body.textContent).toContain('sec-alpha@test.invalid')

    // 최초 인증 및 조회 완료 이후 signOut 실패 + getSession 재확인 실패 설정 (RV-13F1-01)
    let recheckCallCount = 0
    controller.setSignOutHandler(async () => ({
      error: { message: '모의 로그아웃 실패' },
    }))
    controller.setGetSessionHandler(async () => {
      recheckCallCount += 1
      return {
        data: { session: null },
        error: { message: '모의 세션 재확인 네트워크 오류' },
      }
    })

    const beforeBlockedFrom = controller.mocks.from.mock.calls.length

    // 로그아웃 실패 + getSession 재확인 실패 -> 불확실 진입 및 즉시 언마운트
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    })
    await waitFor(() => {
      expect(recheckCallCount).toBeGreaterThanOrEqual(1)
      expect(screen.getByText('인증 상태 확인 필요')).not.toBeNull()
    })
    expect(
      screen.queryByRole('region', { name: '고객 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(screen.queryByRole('button', { name: '데이터 조회' })).toBeNull()
    expect(document.body.textContent).not.toContain('김보안합성')
    expect(document.body.textContent).not.toContain('sec-alpha@test.invalid')
    expect(controller.mocks.from.mock.calls.length).toBe(beforeBlockedFrom)

    // 복구 단계: getSession 정상 복원 -> 세션 상태 다시 확인 -> idle 신규 마운트 및 초기화 확인
    controller.setGetSessionHandler(async () => ({
      data: { session: userA },
      error: null,
    }))
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: '세션 상태 다시 확인' }),
      )
    })
    await waitFor(() => {
      expect(
        screen.getByText('아직 고객 데이터를 조회하지 않았습니다.'),
      ).not.toBeNull()
    })
    expect(
      screen.queryByRole('region', { name: '고객 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(document.body.textContent).not.toContain('김보안합성')
    expect(document.body.textContent).not.toContain('sec-alpha@test.invalid')

    // 명시적 신규 조회 후 전 조건 기본값(검색어 빈 문자열, 필터·정렬 기본값) 및 원본 전체 복원 확인
    await fetchTableAndResolve('customers_practice', SEC_CUSTOMERS)
    const recoveredToolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    expect(within(recoveredToolbar).getByLabelText('고객 검색').value).toBe('')
    expect(within(recoveredToolbar).getByLabelText('지역 필터').value).toBe('')
    expect(within(recoveredToolbar).getByLabelText('연령 필터').value).toBe(
      'all',
    )
    expect(within(recoveredToolbar).getByLabelText('정렬 기준').value).toBe(
      'id',
    )
    expect(within(recoveredToolbar).getByLabelText('정렬 방향').value).toBe(
      'asc',
    )
    expect(
      within(recoveredToolbar).getByRole('status').textContent,
    ).toContain('전체 2건 중 2건 표시')
    expect(document.body.textContent).toContain('김보안합성')
    expect(document.body.textContent).toContain('박일반합성')
  })

  it('SEC-Q-05A: isAuthBusy=true 중 ProtectedRoute Outlet 유지 계약과 고객·상품 페이지 전 툴바 컨트롤 disabled 및 원격 요청 차단을 검증한다 [V4-COM-11, RV-13B-08, UI-CL-02]', async () => {
    const userA = createMockSession(MOCK_USERS.authorized, 'sec-05a-a')

    // Part A-1. 실제 App/AuthProvider 로그아웃 Busy (고객 페이지 — D-02 즉시 무효화 + Outlet 유지)
    const signOutDeferred1 = createDeferred()
    const { controller, unmount: unmountApp1 } = await renderAuthenticatedApp(
      userA,
      '#/customers',
    )
    controller.setSignOutHandler(() => signOutDeferred1.promise)

    await fetchTableAndResolve('customers_practice', SEC_CUSTOMERS)
    const appCusToolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    fireEvent.change(within(appCusToolbar).getByLabelText('고객 검색'), {
      target: { value: '김보안합성' },
    })
    expect(document.body.textContent).toContain('sec-alpha@test.invalid')

    const beforeAppCusFrom = controller.mocks.from.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))

    // D-02 계약: 즉시 세션 무효화 -> 이전 데이터·툴바 제거, ProtectedRoute Outlet 유지(idle), 조회 버튼 disabled
    await waitFor(() => {
      expect(
        screen.getByText('아직 고객 데이터를 조회하지 않았습니다.'),
      ).not.toBeNull()
    })
    expect(
      screen.queryByRole('region', { name: '고객 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(document.body.textContent).not.toContain('김보안합성')
    expect(document.body.textContent).not.toContain('sec-alpha@test.invalid')
    const appCusFetchBtn = screen.getByRole('button', { name: '데이터 조회' })
    expect(appCusFetchBtn.matches(':disabled')).toBe(true)
    fireEvent.click(appCusFetchBtn)
    expect(controller.mocks.from.mock.calls.length).toBe(beforeAppCusFrom)

    await act(async () => {
      signOutDeferred1.resolve({ error: null })
    })
    await waitFor(() => {
      expect(screen.getByText('비로그인 접근 제한')).not.toBeNull()
    })
    unmountApp1()

    // Part A-2. 실제 App/AuthProvider 로그아웃 Busy (상품 페이지 — D-02 즉시 무효화 + Outlet 유지)
    controller.reset()
    const signOutDeferred2 = createDeferred()
    const { unmount: unmountApp2 } = await renderAuthenticatedApp(
      userA,
      '#/products',
    )
    controller.setSignOutHandler(() => signOutDeferred2.promise)
    await fetchTableAndResolve('products_practice', SEC_PRODUCTS)
    const appProdToolbar = screen.getByRole('region', {
      name: '상품 검색 및 정렬 조건',
    })
    fireEvent.change(within(appProdToolbar).getByLabelText('상품명 검색'), {
      target: { value: 'Alpha' },
    })
    expect(document.body.textContent).toContain('Alpha 보안키보드')

    const beforeAppProdFrom = controller.mocks.from.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))

    await waitFor(() => {
      expect(
        screen.getByText('아직 상품 데이터를 조회하지 않았습니다.'),
      ).not.toBeNull()
    })
    expect(
      screen.queryByRole('region', { name: '상품 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(document.body.textContent).not.toContain('Alpha 보안키보드')
    const appProdFetchBtn = screen.getByRole('button', { name: '데이터 조회' })
    expect(appProdFetchBtn.matches(':disabled')).toBe(true)
    fireEvent.click(appProdFetchBtn)
    expect(controller.mocks.from.mock.calls.length).toBe(beforeAppProdFrom)

    await act(async () => {
      signOutDeferred2.resolve({ error: null })
    })
    await waitFor(() => {
      expect(screen.getByText('비로그인 접근 제한')).not.toBeNull()
    })
    unmountApp2()

    // Part B-1. 세션 유지 Busy 페이지 계약 (CustomerList disabled Prop false -> true -> false, 6개 툴바 컨트롤 전수 검증)
    controller.reset()
    const cusRender = render(
      <CustomerList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('customers_practice', SEC_CUSTOMERS)
    const cusToolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    fireEvent.change(within(cusToolbar).getByLabelText('고객 검색'), {
      target: { value: '김보안합성' },
    })
    fireEvent.change(within(cusToolbar).getByLabelText('지역 필터'), {
      target: { value: '서울' },
    })
    fireEvent.change(within(cusToolbar).getByLabelText('정렬 기준'), {
      target: { value: 'name' },
    })
    fireEvent.change(within(cusToolbar).getByLabelText('정렬 방향'), {
      target: { value: 'desc' },
    })
    expect(within(cusToolbar).getByRole('status').textContent).toContain(
      '전체 2건 중 1건 표시',
    )

    const beforeCusBusyFrom = controller.mocks.from.mock.calls.length
    cusRender.rerender(
      <CustomerList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={true}
      />,
    )

    const busyCusToolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    const busyCusControls = [
      within(busyCusToolbar).getByLabelText('고객 검색'),
      within(busyCusToolbar).getByLabelText('지역 필터'),
      within(busyCusToolbar).getByLabelText('연령 필터'),
      within(busyCusToolbar).getByLabelText('정렬 기준'),
      within(busyCusToolbar).getByLabelText('정렬 방향'),
      within(busyCusToolbar).getByRole('button', { name: '검색 조건 초기화' }),
    ]
    for (const ctrl of busyCusControls) {
      expect(ctrl.matches(':disabled')).toBe(true)
    }
    const cusFetchBtn = screen.getByRole('button', { name: '데이터 조회' })
    const cusRefreshBtn = screen.getByRole('button', { name: '데이터 새로고침' })
    expect(cusFetchBtn.matches(':disabled')).toBe(true)
    expect(cusRefreshBtn.matches(':disabled')).toBe(true)

    fireEvent.click(cusFetchBtn)
    fireEvent.click(cusRefreshBtn)
    expect(controller.mocks.from.mock.calls.length).toBe(beforeCusBusyFrom)
    fireEvent.change(busyCusControls[0], { target: { value: '변조시도' } })
    fireEvent.change(busyCusControls[1], { target: { value: '부산' } })
    fireEvent.change(busyCusControls[3], { target: { value: 'age' } })
    fireEvent.click(busyCusControls[5])
    expect(busyCusControls[0].value).toBe('김보안합성')
    expect(busyCusControls[1].value).toBe('서울')
    expect(busyCusControls[3].value).toBe('name')

    cusRender.rerender(
      <CustomerList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    const restoredCusToolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    expect(within(restoredCusToolbar).getByLabelText('고객 검색').value).toBe(
      '김보안합성',
    )
    expect(within(restoredCusToolbar).getByLabelText('지역 필터').value).toBe(
      '서울',
    )
    expect(within(restoredCusToolbar).getByLabelText('연령 필터').value).toBe(
      'all',
    )
    expect(within(restoredCusToolbar).getByLabelText('정렬 기준').value).toBe(
      'name',
    )
    expect(within(restoredCusToolbar).getByLabelText('정렬 방향').value).toBe(
      'desc',
    )
    expect(within(restoredCusToolbar).getByRole('status').textContent).toContain(
      '전체 2건 중 1건 표시',
    )
    expect(document.body.textContent).toContain('김보안합성')
    expect(document.body.textContent).not.toContain('박일반합성')
    expect(
      within(restoredCusToolbar).getByLabelText('고객 검색').matches(':disabled'),
    ).toBe(false)
    expect(
      within(restoredCusToolbar)
        .getByRole('button', { name: '검색 조건 초기화' })
        .matches(':disabled'),
    ).toBe(false)
    expect(
      screen
        .getByRole('button', { name: '데이터 새로고침' })
        .matches(':disabled'),
    ).toBe(false)
    cusRender.unmount()

    // Part B-2. 세션 유지 Busy 페이지 계약 (ProductList disabled Prop false -> true -> false, 7개 툴바 컨트롤 전수 검증)
    controller.reset()
    const prodRender = render(
      <ProductList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('products_practice', SEC_PRODUCTS)
    const prodToolbar = screen.getByRole('region', {
      name: '상품 검색 및 정렬 조건',
    })
    fireEvent.change(within(prodToolbar).getByLabelText('상품명 검색'), {
      target: { value: 'Alpha' },
    })
    fireEvent.change(within(prodToolbar).getByLabelText('최소 가격(원)'), {
      target: { value: '10000' },
    })
    fireEvent.change(within(prodToolbar).getByLabelText('최대 가격(원)'), {
      target: { value: '60000' },
    })
    fireEvent.change(within(prodToolbar).getByLabelText('재고 상태'), {
      target: { value: 'in_stock' },
    })
    fireEvent.change(within(prodToolbar).getByLabelText('정렬 기준'), {
      target: { value: 'price' },
    })
    fireEvent.change(within(prodToolbar).getByLabelText('정렬 방향'), {
      target: { value: 'desc' },
    })
    expect(within(prodToolbar).getByRole('status').textContent).toContain(
      '전체 2건 중 1건 표시',
    )

    const beforeProdBusyFrom = controller.mocks.from.mock.calls.length
    prodRender.rerender(
      <ProductList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={true}
      />,
    )

    const busyProdToolbar = screen.getByRole('region', {
      name: '상품 검색 및 정렬 조건',
    })
    const busyProdControls = [
      within(busyProdToolbar).getByLabelText('상품명 검색'),
      within(busyProdToolbar).getByLabelText('최소 가격(원)'),
      within(busyProdToolbar).getByLabelText('최대 가격(원)'),
      within(busyProdToolbar).getByLabelText('재고 상태'),
      within(busyProdToolbar).getByLabelText('정렬 기준'),
      within(busyProdToolbar).getByLabelText('정렬 방향'),
      within(busyProdToolbar).getByRole('button', { name: '검색 조건 초기화' }),
    ]
    for (const ctrl of busyProdControls) {
      expect(ctrl.matches(':disabled')).toBe(true)
    }
    const prodFetchBtn = screen.getByRole('button', { name: '데이터 조회' })
    const prodRefreshBtn = screen.getByRole('button', {
      name: '데이터 새로고침',
    })
    expect(prodFetchBtn.matches(':disabled')).toBe(true)
    expect(prodRefreshBtn.matches(':disabled')).toBe(true)

    fireEvent.click(prodFetchBtn)
    fireEvent.click(prodRefreshBtn)
    expect(controller.mocks.from.mock.calls.length).toBe(beforeProdBusyFrom)
    fireEvent.change(busyProdControls[0], { target: { value: '변조상품' } })
    fireEvent.change(busyProdControls[1], { target: { value: '99999' } })
    fireEvent.change(busyProdControls[4], { target: { value: 'stock' } })
    fireEvent.click(busyProdControls[6])
    expect(busyProdControls[0].value).toBe('Alpha')
    expect(busyProdControls[1].value).toBe('10000')
    expect(busyProdControls[4].value).toBe('price')

    prodRender.rerender(
      <ProductList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    const restoredProdToolbar = screen.getByRole('region', {
      name: '상품 검색 및 정렬 조건',
    })
    expect(
      within(restoredProdToolbar).getByLabelText('상품명 검색').value,
    ).toBe('Alpha')
    expect(
      within(restoredProdToolbar).getByLabelText('최소 가격(원)').value,
    ).toBe('10000')
    expect(
      within(restoredProdToolbar).getByLabelText('최대 가격(원)').value,
    ).toBe('60000')
    expect(within(restoredProdToolbar).getByLabelText('재고 상태').value).toBe(
      'in_stock',
    )
    expect(within(restoredProdToolbar).getByLabelText('정렬 기준').value).toBe(
      'price',
    )
    expect(within(restoredProdToolbar).getByLabelText('정렬 방향').value).toBe(
      'desc',
    )
    expect(
      within(restoredProdToolbar).getByRole('status').textContent,
    ).toContain('전체 2건 중 1건 표시')
    expect(document.body.textContent).toContain('Alpha 보안키보드')
    expect(document.body.textContent).not.toContain('Beta 보안마우스')
    expect(
      within(restoredProdToolbar)
        .getByLabelText('상품명 검색')
        .matches(':disabled'),
    ).toBe(false)
    expect(
      within(restoredProdToolbar)
        .getByRole('button', { name: '검색 조건 초기화' })
        .matches(':disabled'),
    ).toBe(false)
    expect(
      screen
        .getByRole('button', { name: '데이터 새로고침' })
        .matches(':disabled'),
    ).toBe(false)
    prodRender.unmount()
  })

  it('SEC-Q-05B: 로그아웃 시작 직후 리렌더링 전 동일 틱 조작 및 동기 Ref 세션 무효화 시 동기 가드(isBlockedNow)로 상태 변경 0건 차단을 검증한다 [V4-COM-11, RV-13B-08]', async () => {
    // 1. 실제 CustomerList에서 리렌더링 없이 getCurrentSessionVersion()만 변경된 동일 틱 조작 차단
    let liveSessionVersion = 1
    const { unmount } = render(
      <CustomerList
        sessionVersion={1}
        getCurrentSessionVersion={() => liveSessionVersion}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('customers_practice', SEC_CUSTOMERS)

    const toolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    const searchInput = within(toolbar).getByLabelText('고객 검색')
    const citySelect = within(toolbar).getByLabelText('지역 필터')
    const ageSelect = within(toolbar).getByLabelText('연령 필터')
    const sortKeySelect = within(toolbar).getByLabelText('정렬 기준')
    const sortDirSelect = within(toolbar).getByLabelText('정렬 방향')
    const resetButton = within(toolbar).getByRole('button', {
      name: '검색 조건 초기화',
    })

    fireEvent.change(searchInput, { target: { value: '김보안합성' } })
    expect(searchInput.value).toBe('김보안합성')
    expect(resetButton.matches(':disabled')).toBe(false)

    // 리렌더링 없이 동기 세션 버전 무효화 (-1: Auth Busy / 세션 무효화 동일 틱 시뮬레이션)
    liveSessionVersion = -1
    fireEvent.change(searchInput, { target: { value: '동일틱변조시도' } })
    fireEvent.change(citySelect, { target: { value: '부산' } })
    fireEvent.change(ageSelect, { target: { value: '20s' } })
    fireEvent.change(sortKeySelect, { target: { value: 'name' } })
    fireEvent.change(sortDirSelect, { target: { value: 'desc' } })
    fireEvent.click(resetButton)

    // UI disabled 이전이라도 동기 가드(isBlockedNow)로 전 액션 상태 변이 0건
    expect(searchInput.value).toBe('김보안합성')
    expect(citySelect.value).toBe('')
    expect(ageSelect.value).toBe('all')
    expect(sortKeySelect.value).toBe('id')
    expect(sortDirSelect.value).toBe('asc')
    unmount()

    // 2. 실제 ProductList에서 리렌더링 전 동일 틱 동기 가드 검증 (검색·가격·재고·정렬·초기화 전수)
    getController().reset()
    let liveProdVersion = 1
    const { unmount: unmountProd } = render(
      <ProductList
        sessionVersion={1}
        getCurrentSessionVersion={() => liveProdVersion}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('products_practice', SEC_PRODUCTS)
    const prodToolbar = screen.getByRole('region', {
      name: '상품 검색 및 정렬 조건',
    })
    const prodSearch = within(prodToolbar).getByLabelText('상품명 검색')
    const prodMin = within(prodToolbar).getByLabelText('최소 가격(원)')
    const prodMax = within(prodToolbar).getByLabelText('최대 가격(원)')
    const prodStock = within(prodToolbar).getByLabelText('재고 상태')
    const prodSortKey = within(prodToolbar).getByLabelText('정렬 기준')
    const prodSortDir = within(prodToolbar).getByLabelText('정렬 방향')
    const prodReset = within(prodToolbar).getByRole('button', {
      name: '검색 조건 초기화',
    })
    fireEvent.change(prodSearch, { target: { value: 'Alpha' } })
    expect(prodSearch.value).toBe('Alpha')

    liveProdVersion = -1
    fireEvent.change(prodSearch, { target: { value: '동일틱상품변조' } })
    fireEvent.change(prodMin, { target: { value: '30000' } })
    fireEvent.change(prodMax, { target: { value: '90000' } })
    fireEvent.change(prodStock, { target: { value: 'out_of_stock' } })
    fireEvent.change(prodSortKey, { target: { value: 'price' } })
    fireEvent.change(prodSortDir, { target: { value: 'desc' } })
    fireEvent.click(prodReset)
    expect(prodSearch.value).toBe('Alpha')
    expect(prodMin.value).toBe('')
    expect(prodMax.value).toBe('')
    expect(prodStock.value).toBe('all')
    expect(prodSortKey.value).toBe('id')
    expect(prodSortDir.value).toBe('asc')
    unmountProd()

    // 3. 실제 OrderList에서도 승인 RTM 3페이지 공통 계약에 따라 동일 틱 동기 가드 검증 (RV-13F1-04)
    getController().reset()
    let liveOrderVersion = 1
    render(
      <OrderList
        sessionVersion={1}
        getCurrentSessionVersion={() => liveOrderVersion}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('orders_practice', SEC_ORDERS)
    const orderToolbar = screen.getByRole('region', {
      name: '주문 검색 및 정렬 조건',
    })
    const orderSearch = within(orderToolbar).getByLabelText('주문 검색')
    const orderProduct = within(orderToolbar).getByLabelText('상품 필터')
    const orderStart = within(orderToolbar).getByLabelText('주문 시작일')
    const orderEnd = within(orderToolbar).getByLabelText('주문 종료일')
    const orderSortKey = within(orderToolbar).getByLabelText('정렬 기준')
    const orderSortDir = within(orderToolbar).getByLabelText('정렬 방향')
    const orderReset = within(orderToolbar).getByRole('button', {
      name: '검색 조건 초기화',
    })
    fireEvent.change(orderSearch, { target: { value: '김보안합성' } })
    expect(orderSearch.value).toBe('김보안합성')

    liveOrderVersion = -1
    fireEvent.change(orderSearch, { target: { value: '동일틱주문변조' } })
    fireEvent.change(orderProduct, { target: { value: 'Beta 보안마우스' } })
    fireEvent.change(orderStart, { target: { value: '2026-01-21' } })
    fireEvent.change(orderEnd, { target: { value: '2026-01-21' } })
    fireEvent.change(orderSortKey, { target: { value: 'quantity' } })
    fireEvent.change(orderSortDir, { target: { value: 'desc' } })
    fireEvent.click(orderReset)
    expect(orderSearch.value).toBe('김보안합성')
    expect(orderProduct.value).toBe('')
    expect(orderStart.value).toBe('')
    expect(orderEnd.value).toBe('')
    expect(orderSortKey.value).toBe('id')
    expect(orderSortDir.value).toBe('asc')
  })

  it('SEC-Q-06: 페이지 이탈·재진입 시 idle 초기화 및 RLS 0건 미허용 사용자에서 툴바 미노출·예외 0건을 검증한다 [V4-COM-11, RSK-V3-05, RSK-V3-16]', async () => {
    const userA = createMockSession(MOCK_USERS.authorized, 'sec-06-a')
    await renderAuthenticatedApp(userA, '#/customers')

    await fetchTableAndResolve('customers_practice', SEC_CUSTOMERS)
    const toolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    fireEvent.change(within(toolbar).getByLabelText('고객 검색'), {
      target: { value: '김보안합성' },
    })

    // /products 이동 후 /customers 재진입 -> idle 초기화, 이전 검색어 미복원
    navigateToMenu('상품 상세 조회')
    expect(
      screen.getByText('아직 상품 데이터를 조회하지 않았습니다.'),
    ).not.toBeNull()

    // RLS 0건 응답(미허용 사용자 상황) -> 툴바 미노출·예외 0건
    await fetchTableAndResolve('products_practice', [])
    expect(
      screen.queryByRole('region', { name: '상품 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(
      screen.getByText('조회된 상품 데이터가 없습니다. (0건)'),
    ).not.toBeNull()

    navigateToMenu('고객 상세 조회')
    expect(
      screen.getByText('아직 고객 데이터를 조회하지 않았습니다.'),
    ).not.toBeNull()
    expect(
      screen.queryByRole('region', { name: '고객 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(document.body.textContent).not.toContain('김보안합성')
  })
})

describe('V4.0 횡단 원격 요청 차단 시험 (NET-Q-01A ~ NET-Q-03)', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('NET-Q-01A: 고객 페이지 검색어·지역·연령·정렬·초기화 각 조작 직후 from/SELECT/HEAD 증가량이 모두 0건임을 검증한다 [V4-COM-01, RSK-V3-04, RSK-V3-17]', async () => {
    const controller = getController()
    render(
      <CustomerList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('customers_practice', SEC_CUSTOMERS)

    const baseFrom = controller.mocks.from.mock.calls.length
    const baseSelect =
      controller.getPendingSelectRequests('customers_practice').length
    const baseHead = controller.getPendingHeadRequests().length
    const assertZero = () => {
      expect(controller.mocks.from.mock.calls.length).toBe(baseFrom)
      expect(
        controller.getPendingSelectRequests('customers_practice').length,
      ).toBe(baseSelect)
      expect(controller.getPendingHeadRequests().length).toBe(baseHead)
    }

    const toolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    fireEvent.change(within(toolbar).getByLabelText('고객 검색'), {
      target: { value: '김보안' },
    })
    assertZero()
    fireEvent.change(within(toolbar).getByLabelText('지역 필터'), {
      target: { value: '서울' },
    })
    assertZero()
    fireEvent.change(within(toolbar).getByLabelText('연령 필터'), {
      target: { value: '30s' },
    })
    assertZero()
    fireEvent.change(within(toolbar).getByLabelText('정렬 기준'), {
      target: { value: 'age' },
    })
    assertZero()
    fireEvent.change(within(toolbar).getByLabelText('정렬 방향'), {
      target: { value: 'desc' },
    })
    assertZero()
    fireEvent.click(
      within(toolbar).getByRole('button', { name: '검색 조건 초기화' }),
    )
    assertZero()
  })

  it('NET-Q-01B: 상품 페이지 검색어·가격·재고·정렬·초기화 각 조작 직후 from/SELECT/HEAD 증가량이 모두 0건임을 검증한다 [V4-COM-01, RSK-V3-04, RSK-V3-17]', async () => {
    const controller = getController()
    render(
      <ProductList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('products_practice', SEC_PRODUCTS)

    const baseFrom = controller.mocks.from.mock.calls.length
    const baseSelect =
      controller.getPendingSelectRequests('products_practice').length
    const baseHead = controller.getPendingHeadRequests().length
    const assertZero = () => {
      expect(controller.mocks.from.mock.calls.length).toBe(baseFrom)
      expect(
        controller.getPendingSelectRequests('products_practice').length,
      ).toBe(baseSelect)
      expect(controller.getPendingHeadRequests().length).toBe(baseHead)
    }

    const toolbar = screen.getByRole('region', {
      name: '상품 검색 및 정렬 조건',
    })
    fireEvent.change(within(toolbar).getByLabelText('상품명 검색'), {
      target: { value: 'Alpha' },
    })
    assertZero()
    fireEvent.change(within(toolbar).getByLabelText('최소 가격(원)'), {
      target: { value: '10000' },
    })
    assertZero()
    fireEvent.change(within(toolbar).getByLabelText('최대 가격(원)'), {
      target: { value: '60000' },
    })
    assertZero()
    fireEvent.change(within(toolbar).getByLabelText('재고 상태'), {
      target: { value: 'in_stock' },
    })
    assertZero()
    fireEvent.change(within(toolbar).getByLabelText('정렬 기준'), {
      target: { value: 'price' },
    })
    assertZero()
    fireEvent.change(within(toolbar).getByLabelText('정렬 방향'), {
      target: { value: 'desc' },
    })
    assertZero()
    fireEvent.click(
      within(toolbar).getByRole('button', { name: '검색 조건 초기화' }),
    )
    assertZero()
  })

  it('NET-Q-01C: 주문 페이지 검색어·상품·날짜·정렬·초기화 각 조작 직후 from/SELECT/HEAD 증가량이 모두 0건임을 검증한다 [V4-COM-01, RSK-V3-04, RSK-V3-17]', async () => {
    const controller = getController()
    render(
      <OrderList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('orders_practice', SEC_ORDERS)

    const baseFrom = controller.mocks.from.mock.calls.length
    const baseSelect =
      controller.getPendingSelectRequests('orders_practice').length
    const baseHead = controller.getPendingHeadRequests().length
    const assertZero = () => {
      expect(controller.mocks.from.mock.calls.length).toBe(baseFrom)
      expect(
        controller.getPendingSelectRequests('orders_practice').length,
      ).toBe(baseSelect)
      expect(controller.getPendingHeadRequests().length).toBe(baseHead)
    }

    const toolbar = screen.getByRole('region', {
      name: '주문 검색 및 정렬 조건',
    })
    fireEvent.change(within(toolbar).getByLabelText('주문 검색'), {
      target: { value: 'Alpha' },
    })
    assertZero()
    fireEvent.change(within(toolbar).getByLabelText('상품 필터'), {
      target: { value: 'Alpha 보안키보드' },
    })
    assertZero()
    fireEvent.change(within(toolbar).getByLabelText('주문 시작일'), {
      target: { value: '2026-01-20' },
    })
    assertZero()
    fireEvent.change(within(toolbar).getByLabelText('주문 종료일'), {
      target: { value: '2026-01-21' },
    })
    assertZero()
    fireEvent.change(within(toolbar).getByLabelText('정렬 기준'), {
      target: { value: 'quantity' },
    })
    assertZero()
    fireEvent.change(within(toolbar).getByLabelText('정렬 방향'), {
      target: { value: 'desc' },
    })
    assertZero()
    fireEvent.click(
      within(toolbar).getByRole('button', { name: '검색 조건 초기화' }),
    )
    assertZero()
  })

  it('NET-Q-02: 양성 대조군으로서 고객·상품·주문 각 페이지 명시적 데이터 새로고침 클릭 시 mocks.from과 SELECT가 정확히 +1 증가함을 검증한다 [V4-COM-01]', async () => {
    const controller = getController()
    const pages = [
      {
        el: (
          <CustomerList
            sessionVersion={1}
            getCurrentSessionVersion={() => 1}
            disabled={false}
          />
        ),
        table: 'customers_practice',
        rows: SEC_CUSTOMERS,
        regionName: '고객 검색 및 정렬 조건',
      },
      {
        el: (
          <ProductList
            sessionVersion={1}
            getCurrentSessionVersion={() => 1}
            disabled={false}
          />
        ),
        table: 'products_practice',
        rows: SEC_PRODUCTS,
        regionName: '상품 검색 및 정렬 조건',
      },
      {
        el: (
          <OrderList
            sessionVersion={1}
            getCurrentSessionVersion={() => 1}
            disabled={false}
          />
        ),
        table: 'orders_practice',
        rows: SEC_ORDERS,
        regionName: '주문 검색 및 정렬 조건',
      },
    ]

    for (const p of pages) {
      controller.reset()
      const { unmount } = render(p.el)
      await fetchTableAndResolve(p.table, p.rows)
      expect(screen.getByRole('region', { name: p.regionName })).not.toBeNull()

      const beforeFrom = controller.mocks.from.mock.calls.length
      const beforeSelect = controller.getPendingSelectRequests(p.table).length

      fireEvent.click(screen.getByRole('button', { name: '데이터 새로고침' }))
      const pending = controller.getPendingSelectRequests(p.table)
      expect(controller.mocks.from.mock.calls.length).toBe(beforeFrom + 1)
      expect(pending).toHaveLength(beforeSelect + 1)

      await act(async () => {
        pending[pending.length - 1].deferred.resolve({
          data: p.rows,
          error: null,
        })
      })
      unmount()
    }
  })

  it('NET-Q-03: 3개 페이지 로딩 진행 중 추가 요청 0건·툴바 비활성 및 세션 전환 후 이전 세션 지연 응답 반영 0건을 검증한다 [V4-COM-01, V4-COM-11, RSK-V3-17]', async () => {
    const controller = getController()
    const pages = [
      {
        Component: CustomerList,
        table: 'customers_practice',
        rows: SEC_CUSTOMERS,
        staleRows: [
          {
            id: 9991,
            name: '이전세션유령고객',
            email: 'stale@test.invalid',
            city: '대전',
            age: 40,
            created_at: '2026-01-01T00:00:00Z',
          },
        ],
        staleMarker: '이전세션유령고객',
        regionName: '고객 검색 및 정렬 조건',
        searchLabel: '고객 검색',
      },
      {
        Component: ProductList,
        table: 'products_practice',
        rows: SEC_PRODUCTS,
        staleRows: [
          {
            id: 9992,
            product_name: '이전세션유령상품',
            price: 99000,
            stock: 1,
            created_at: '2026-01-01T00:00:00Z',
          },
        ],
        staleMarker: '이전세션유령상품',
        regionName: '상품 검색 및 정렬 조건',
        searchLabel: '상품명 검색',
      },
      {
        Component: OrderList,
        table: 'orders_practice',
        rows: SEC_ORDERS,
        staleRows: [
          {
            id: 9993,
            quantity: 9,
            ordered_at: '2026-01-01T00:00:00Z',
            customer: { name: '이전세션유령주문고객' },
            product: { product_name: '유령상품', price: 10000 },
          },
        ],
        staleMarker: '이전세션유령주문고객',
        regionName: '주문 검색 및 정렬 조건',
        searchLabel: '주문 검색',
      },
    ]

    for (const p of pages) {
      controller.reset()
      let activeVersion = 1
      const PageComp = p.Component
      const { unmount } = render(
        <PageComp
          sessionVersion={1}
          getCurrentSessionVersion={() => activeVersion}
          disabled={false}
        />,
      )
      await fetchTableAndResolve(p.table, p.rows)

      // 재조회 로딩 시작 -> 툴바 비활성 및 중복 클릭 시 추가 요청 0건
      const beforeFrom = controller.mocks.from.mock.calls.length
      fireEvent.click(screen.getByRole('button', { name: '데이터 새로고침' }))
      expect(controller.mocks.from.mock.calls.length).toBe(beforeFrom + 1)

      const toolbar = screen.getByRole('region', { name: p.regionName })
      expect(
        within(toolbar).getByLabelText(p.searchLabel).matches(':disabled'),
      ).toBe(true)

      fireEvent.click(screen.getByRole('button', { name: '데이터 새로고침' }))
      expect(controller.mocks.from.mock.calls.length).toBe(beforeFrom + 1)

      // 세션 버전 전환 후 이전 세션 지연 응답 도착 -> 화면 반영 0건
      activeVersion = 2
      const pending = controller.getPendingSelectRequests(p.table)
      await act(async () => {
        pending[pending.length - 1].deferred.resolve({
          data: p.staleRows,
          error: null,
        })
      })
      expect(document.body.textContent).not.toContain(p.staleMarker)
      unmount()
    }
  })
})

describe('V4.0 횡단 데이터 불변성 시험 (IMM-Q-01A ~ IMM-Q-02)', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('IMM-Q-01A: Object.freeze된 응답 배열로 고객·상품·주문 3개 페이지 정렬·필터·초기화 반복 시 원본 배열 순서가 100% 불변임을 검증한다 [V4-COM-02]', async () => {
    const controller = getController()
    const frozenCustomers = Object.freeze([...SEC_CUSTOMERS])
    const frozenProducts = Object.freeze([...SEC_PRODUCTS])
    const frozenOrders = Object.freeze([...SEC_ORDERS])

    // 고객
    const r1 = render(
      <CustomerList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('customers_practice', frozenCustomers)
    const ct = screen.getByRole('region', { name: '고객 검색 및 정렬 조건' })
    fireEvent.change(within(ct).getByLabelText('정렬 기준'), {
      target: { value: 'name' },
    })
    fireEvent.change(within(ct).getByLabelText('정렬 방향'), {
      target: { value: 'desc' },
    })
    fireEvent.click(
      within(ct).getByRole('button', { name: '검색 조건 초기화' }),
    )
    expect(frozenCustomers.map((r) => r.id)).toEqual([9101, 9102])
    r1.unmount()

    // 상품
    controller.reset()
    const r2 = render(
      <ProductList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('products_practice', frozenProducts)
    const pt = screen.getByRole('region', { name: '상품 검색 및 정렬 조건' })
    fireEvent.change(within(pt).getByLabelText('정렬 기준'), {
      target: { value: 'price' },
    })
    fireEvent.change(within(pt).getByLabelText('정렬 방향'), {
      target: { value: 'desc' },
    })
    fireEvent.click(
      within(pt).getByRole('button', { name: '검색 조건 초기화' }),
    )
    expect(frozenProducts.map((r) => r.id)).toEqual([9201, 9202])
    r2.unmount()

    // 주문
    controller.reset()
    const r3 = render(
      <OrderList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('orders_practice', frozenOrders)
    const ot = screen.getByRole('region', { name: '주문 검색 및 정렬 조건' })
    fireEvent.change(within(ot).getByLabelText('정렬 기준'), {
      target: { value: 'quantity' },
    })
    fireEvent.change(within(ot).getByLabelText('정렬 방향'), {
      target: { value: 'desc' },
    })
    fireEvent.click(
      within(ot).getByRole('button', { name: '검색 조건 초기화' }),
    )
    expect(frozenOrders.map((r) => r.id)).toEqual([9301, 9302])
    r3.unmount()
  })

  it('IMM-Q-01B: 행 객체까지 재귀 deepFreeze된 응답으로 3개 페이지 전 조작 시 행 속성 변이 0건 및 예외 0건을 검증한다 [V4-COM-02]', async () => {
    const controller = getController()
    const beforeCustomers = cloneSnapshot(SEC_CUSTOMERS)
    const beforeProducts = cloneSnapshot(SEC_PRODUCTS)
    const beforeOrders = cloneSnapshot(SEC_ORDERS)

    // 고객
    const r1 = render(
      <CustomerList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('customers_practice', SEC_CUSTOMERS)
    const ct = screen.getByRole('region', { name: '고객 검색 및 정렬 조건' })
    fireEvent.change(within(ct).getByLabelText('고객 검색'), {
      target: { value: '김보안' },
    })
    fireEvent.change(within(ct).getByLabelText('정렬 기준'), {
      target: { value: 'age' },
    })
    expect(SEC_CUSTOMERS).toEqual(beforeCustomers)
    r1.unmount()

    // 상품
    controller.reset()
    const r2 = render(
      <ProductList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('products_practice', SEC_PRODUCTS)
    const pt = screen.getByRole('region', { name: '상품 검색 및 정렬 조건' })
    fireEvent.change(within(pt).getByLabelText('상품명 검색'), {
      target: { value: 'Alpha' },
    })
    fireEvent.change(within(pt).getByLabelText('정렬 기준'), {
      target: { value: 'stock' },
    })
    expect(SEC_PRODUCTS).toEqual(beforeProducts)
    r2.unmount()

    // 주문
    controller.reset()
    const r3 = render(
      <OrderList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('orders_practice', SEC_ORDERS)
    const ot = screen.getByRole('region', { name: '주문 검색 및 정렬 조건' })
    fireEvent.change(within(ot).getByLabelText('주문 검색'), {
      target: { value: 'Alpha' },
    })
    fireEvent.change(within(ot).getByLabelText('정렬 기준'), {
      target: { value: 'orderedAt' },
    })
    expect(SEC_ORDERS).toEqual(beforeOrders)
    r3.unmount()
  })

  it('IMM-Q-02: 부동소수점·불완전 행 포함 주문 목록에서 정렬·필터 반복 후 summarizeOrders 산출 수치 및 불완전 경고가 100% 불변임을 검증한다 [V4-COM-02, V4-ORD-06A, RSK-V3-08]', async () => {
    const floatOrders = deepFreeze([
      {
        id: 9401,
        quantity: 1,
        ordered_at: '2026-01-20T01:00:00Z',
        customer: { name: '부동고객1' },
        product: { product_name: '소수상품A', price: 100.1 },
      },
      {
        id: 9402,
        quantity: 2,
        ordered_at: '2026-01-21T01:00:00Z',
        customer: { name: '부동고객2' },
        product: { product_name: '소수상품B', price: 200.2 },
      },
      {
        id: 9403,
        quantity: 3,
        ordered_at: '2026-01-22T01:00:00Z',
        customer: { name: '불완전고객' },
        product: null,
      },
    ])

    const { container } = render(
      <OrderList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('orders_practice', floatOrders)

    const summaryBefore = container.querySelector('.order-summary-section')?.textContent
    expect(summaryBefore).toBeTruthy()

    const ot = screen.getByRole('region', { name: '주문 검색 및 정렬 조건' })
    fireEvent.change(within(ot).getByLabelText('정렬 기준'), {
      target: { value: 'quantity' },
    })
    fireEvent.change(within(ot).getByLabelText('정렬 방향'), {
      target: { value: 'desc' },
    })
    fireEvent.change(within(ot).getByLabelText('주문 검색'), {
      target: { value: '부동고객1' },
    })
    fireEvent.click(
      within(ot).getByRole('button', { name: '검색 조건 초기화' }),
    )

    expect(container.querySelector('.order-summary-section')?.textContent).toBe(
      summaryBefore,
    )
  })
})

describe('V4.0 횡단 개인정보(PII) 비영속화 시험 (PII-Q-01A ~ PII-Q-02)', () => {
  const SYNTHETIC_PII_NAME = '[MOCK] 홍합성PII_9X7Z'
  const SYNTHETIC_PII_EMAIL = 'synthetic-pii-9x7z@test.invalid'

  beforeEach(() => {
    getController().reset()
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    window.localStorage.clear()
    window.sessionStorage.clear()
    window.history.replaceState(null, '', '/#/')
  })

  it('PII-Q-01A: 기존 합성 인증 저장소 유지 상태에서 합성 PII 검색·필터·초기화 전후 저장소 스냅샷 불변 및 검색 기인 setItem/removeItem/clear 호출 0건을 검증한다 [V4-COM-11, RV-13B-10, RSK-V3-07]', async () => {
    const SYNTHETIC_PII_PRODUCT = '[MOCK] 합성보안상품_9X7Z'

    // 기존 인증 저장소 엔트리 보존 전제 설정 (실제 키: sb-mock-auth-token, sb-mock-session-marker)
    window.localStorage.setItem(
      'sb-mock-auth-token',
      '{"marker":"synthetic-auth-preserved"}',
    )
    window.sessionStorage.setItem(
      'sb-mock-session-marker',
      '{"marker":"synthetic-session-preserved"}',
    )
    const beforeLocal = snapshotStorage(window.localStorage)
    const beforeSession = snapshotStorage(window.sessionStorage)

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
    const removeItemSpy = vi.spyOn(Storage.prototype, 'removeItem')
    const clearSpy = vi.spyOn(Storage.prototype, 'clear')

    const piiCustomers = deepFreeze([
      {
        id: 9501,
        name: SYNTHETIC_PII_NAME,
        email: SYNTHETIC_PII_EMAIL,
        city: '서울',
        age: 30,
        created_at: '2026-01-10T01:00:00Z',
      },
    ])
    const piiProducts = deepFreeze([
      {
        id: 9601,
        product_name: SYNTHETIC_PII_PRODUCT,
        price: 45000,
        stock: 5,
        created_at: '2026-01-10T01:00:00Z',
      },
    ])
    const piiOrders = deepFreeze([
      {
        id: 9701,
        quantity: 2,
        ordered_at: '2026-01-20T01:00:00Z',
        customer: { name: SYNTHETIC_PII_NAME },
        product: { product_name: SYNTHETIC_PII_PRODUCT, price: 45000 },
      },
    ])

    // 1. 고객 페이지
    const r1 = render(
      <CustomerList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('customers_practice', piiCustomers)
    const ct = screen.getByRole('region', { name: '고객 검색 및 정렬 조건' })
    const cSearch = within(ct).getByLabelText('고객 검색')
    fireEvent.change(cSearch, { target: { value: SYNTHETIC_PII_EMAIL } })
    expect(cSearch.value).toBe(SYNTHETIC_PII_EMAIL)
    expect(within(ct).getByRole('status').textContent).toContain(
      '전체 1건 중 1건 표시',
    )
    fireEvent.change(within(ct).getByLabelText('지역 필터'), {
      target: { value: '서울' },
    })
    fireEvent.click(within(ct).getByRole('button', { name: '검색 조건 초기화' }))
    r1.unmount()

    expect(setItemSpy).not.toHaveBeenCalled()
    expect(removeItemSpy).not.toHaveBeenCalled()
    expect(clearSpy).not.toHaveBeenCalled()
    expect(snapshotStorage(window.localStorage)).toEqual(beforeLocal)
    expect(snapshotStorage(window.sessionStorage)).toEqual(beforeSession)

    // 2. 상품 페이지 (RV-13F1-03 승인 RTM 3페이지 공통 범위)
    getController().reset()
    const r2 = render(
      <ProductList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('products_practice', piiProducts)
    const pt = screen.getByRole('region', { name: '상품 검색 및 정렬 조건' })
    const pSearch = within(pt).getByLabelText('상품명 검색')
    fireEvent.change(pSearch, { target: { value: SYNTHETIC_PII_PRODUCT } })
    expect(pSearch.value).toBe(SYNTHETIC_PII_PRODUCT)
    expect(within(pt).getByRole('status').textContent).toContain(
      '전체 1건 중 1건 표시',
    )
    fireEvent.change(within(pt).getByLabelText('재고 상태'), {
      target: { value: 'in_stock' },
    })
    fireEvent.change(within(pt).getByLabelText('정렬 기준'), {
      target: { value: 'price' },
    })
    fireEvent.click(within(pt).getByRole('button', { name: '검색 조건 초기화' }))
    r2.unmount()

    expect(setItemSpy).not.toHaveBeenCalled()
    expect(removeItemSpy).not.toHaveBeenCalled()
    expect(clearSpy).not.toHaveBeenCalled()
    expect(snapshotStorage(window.localStorage)).toEqual(beforeLocal)
    expect(snapshotStorage(window.sessionStorage)).toEqual(beforeSession)

    // 3. 주문 페이지 (RV-13F1-03 승인 RTM 3페이지 공통 범위)
    getController().reset()
    const r3 = render(
      <OrderList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('orders_practice', piiOrders)
    const ot = screen.getByRole('region', { name: '주문 검색 및 정렬 조건' })
    const oSearch = within(ot).getByLabelText('주문 검색')
    fireEvent.change(oSearch, { target: { value: SYNTHETIC_PII_NAME } })
    expect(oSearch.value).toBe(SYNTHETIC_PII_NAME)
    expect(within(ot).getByRole('status').textContent).toContain(
      '전체 1건 중 1건 표시',
    )
    fireEvent.change(within(ot).getByLabelText('상품 필터'), {
      target: { value: SYNTHETIC_PII_PRODUCT },
    })
    fireEvent.change(within(ot).getByLabelText('정렬 기준'), {
      target: { value: 'quantity' },
    })
    fireEvent.click(within(ot).getByRole('button', { name: '검색 조건 초기화' }))
    r3.unmount()

    expect(setItemSpy).not.toHaveBeenCalled()
    expect(removeItemSpy).not.toHaveBeenCalled()
    expect(clearSpy).not.toHaveBeenCalled()
    expect(snapshotStorage(window.localStorage)).toEqual(beforeLocal)
    expect(snapshotStorage(window.sessionStorage)).toEqual(beforeSession)

    const allStoredText =
      JSON.stringify(snapshotStorage(window.localStorage)) +
      JSON.stringify(snapshotStorage(window.sessionStorage))
    expect(allStoredText).not.toContain(SYNTHETIC_PII_NAME)
    expect(allStoredText).not.toContain(SYNTHETIC_PII_EMAIL)
    expect(allStoredText).not.toContain(SYNTHETIC_PII_PRODUCT)
  })

  it('PII-Q-01B: 합성 PII 검색·필터·정렬·초기화 중 URL pathname/search/hash 미기록 및 history.pushState/replaceState 호출 0건을 검증한다 [V4-COM-11, RV-13B-10, RSK-V3-12]', async () => {
    const SYNTHETIC_PII_PRODUCT = '[MOCK] 합성보안상품_9X7Z'

    window.history.replaceState(null, '', '/#/customers')
    const initialPathname = window.location.pathname
    const initialSearch = window.location.search
    const initialHash = window.location.hash
    const pushSpy = vi.spyOn(window.history, 'pushState')
    const replaceSpy = vi.spyOn(window.history, 'replaceState')

    const piiCustomers = deepFreeze([
      {
        id: 9502,
        name: SYNTHETIC_PII_NAME,
        email: SYNTHETIC_PII_EMAIL,
        city: '부산',
        age: 29,
        created_at: '2026-01-11T01:00:00Z',
      },
    ])
    const piiProducts = deepFreeze([
      {
        id: 9602,
        product_name: SYNTHETIC_PII_PRODUCT,
        price: 30000,
        stock: 4,
        created_at: '2026-01-11T01:00:00Z',
      },
    ])
    const piiOrders = deepFreeze([
      {
        id: 9702,
        quantity: 3,
        ordered_at: '2026-01-21T01:00:00Z',
        customer: { name: SYNTHETIC_PII_NAME },
        product: { product_name: SYNTHETIC_PII_PRODUCT, price: 30000 },
      },
    ])

    // 1. 고객 페이지
    const r1 = render(
      <CustomerList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('customers_practice', piiCustomers)
    const ct = screen.getByRole('region', { name: '고객 검색 및 정렬 조건' })
    const cSearch = within(ct).getByLabelText('고객 검색')
    fireEvent.change(cSearch, { target: { value: SYNTHETIC_PII_NAME } })
    expect(cSearch.value).toBe(SYNTHETIC_PII_NAME)
    fireEvent.change(within(ct).getByLabelText('정렬 기준'), {
      target: { value: 'name' },
    })
    fireEvent.click(within(ct).getByRole('button', { name: '검색 조건 초기화' }))
    r1.unmount()

    expect(pushSpy).not.toHaveBeenCalled()
    expect(replaceSpy).not.toHaveBeenCalled()
    expect(window.location.pathname).toBe(initialPathname)
    expect(window.location.search).toBe(initialSearch)
    expect(window.location.hash).toBe(initialHash)

    // 2. 상품 페이지 (RV-13F1-03 승인 RTM 3페이지 공통 범위)
    getController().reset()
    const r2 = render(
      <ProductList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('products_practice', piiProducts)
    const pt = screen.getByRole('region', { name: '상품 검색 및 정렬 조건' })
    const pSearch = within(pt).getByLabelText('상품명 검색')
    fireEvent.change(pSearch, { target: { value: SYNTHETIC_PII_PRODUCT } })
    expect(pSearch.value).toBe(SYNTHETIC_PII_PRODUCT)
    fireEvent.change(within(pt).getByLabelText('정렬 기준'), {
      target: { value: 'price' },
    })
    fireEvent.click(within(pt).getByRole('button', { name: '검색 조건 초기화' }))
    r2.unmount()

    expect(pushSpy).not.toHaveBeenCalled()
    expect(replaceSpy).not.toHaveBeenCalled()
    expect(window.location.pathname).toBe(initialPathname)
    expect(window.location.search).toBe(initialSearch)
    expect(window.location.hash).toBe(initialHash)

    // 3. 주문 페이지 (RV-13F1-03 승인 RTM 3페이지 공통 범위)
    getController().reset()
    const r3 = render(
      <OrderList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('orders_practice', piiOrders)
    const ot = screen.getByRole('region', { name: '주문 검색 및 정렬 조건' })
    const oSearch = within(ot).getByLabelText('주문 검색')
    fireEvent.change(oSearch, { target: { value: SYNTHETIC_PII_NAME } })
    expect(oSearch.value).toBe(SYNTHETIC_PII_NAME)
    fireEvent.change(within(ot).getByLabelText('정렬 기준'), {
      target: { value: 'orderedAt' },
    })
    fireEvent.click(within(ot).getByRole('button', { name: '검색 조건 초기화' }))
    r3.unmount()

    expect(pushSpy).not.toHaveBeenCalled()
    expect(replaceSpy).not.toHaveBeenCalled()
    expect(window.location.pathname).toBe(initialPathname)
    expect(window.location.search).toBe(initialSearch)
    expect(window.location.hash).toBe(initialHash)
    const fullUrlText = `${window.location.pathname}${window.location.search}${window.location.hash}`
    expect(fullUrlText).not.toContain(SYNTHETIC_PII_NAME)
    expect(fullUrlText).not.toContain(SYNTHETIC_PII_EMAIL)
    expect(fullUrlText).not.toContain(SYNTHETIC_PII_PRODUCT)
  })

  it('PII-Q-02: 합성 PII 검색·필터·초기화 중 승인 감시 대상 4개 Console 메서드(log/info/warn/debug)에 민감 검색어가 0건 출력됨을 검증한다 [V4-COM-11, RV-13B-10, RSK-V3-18]', async () => {
    const SYNTHETIC_PII_PRODUCT = '[MOCK] 합성보안상품_9X7Z'
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {})

    const piiCustomers = deepFreeze([
      {
        id: 9503,
        name: SYNTHETIC_PII_NAME,
        email: SYNTHETIC_PII_EMAIL,
        city: '서울',
        age: 35,
        created_at: '2026-01-12T01:00:00Z',
      },
      {
        id: 9504,
        name: '[MOCK] 이대조합성',
        email: 'control-beta@test.invalid',
        city: '부산',
        age: 25,
        created_at: '2026-01-13T01:00:00Z',
      },
    ])
    const piiProducts = deepFreeze([
      {
        id: 9603,
        product_name: SYNTHETIC_PII_PRODUCT,
        price: 50000,
        stock: 6,
        created_at: '2026-01-12T01:00:00Z',
      },
      {
        id: 9604,
        product_name: 'Control 상품B',
        price: 80000,
        stock: 0,
        created_at: '2026-01-13T01:00:00Z',
      },
    ])
    const piiOrders = deepFreeze([
      {
        id: 9703,
        quantity: 2,
        ordered_at: '2026-01-22T01:00:00Z',
        customer: { name: SYNTHETIC_PII_NAME },
        product: { product_name: SYNTHETIC_PII_PRODUCT, price: 50000 },
      },
      {
        id: 9704,
        quantity: 1,
        ordered_at: '2026-01-23T01:00:00Z',
        customer: { name: '[MOCK] 이대조합성' },
        product: { product_name: 'Control 상품B', price: 80000 },
      },
    ])

    // 1. 고객 페이지 (검색 + 지역/연령 필터 + 정렬 기준/방향 + 초기화)
    const r1 = render(
      <CustomerList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('customers_practice', piiCustomers)
    const ct = screen.getByRole('region', { name: '고객 검색 및 정렬 조건' })
    const cSearch = within(ct).getByLabelText('고객 검색')
    const cCity = within(ct).getByLabelText('지역 필터')
    const cAge = within(ct).getByLabelText('연령 필터')
    const cSortKey = within(ct).getByLabelText('정렬 기준')
    const cSortDir = within(ct).getByLabelText('정렬 방향')

    fireEvent.change(cSearch, { target: { value: SYNTHETIC_PII_EMAIL } })
    fireEvent.change(cCity, { target: { value: '서울' } })
    fireEvent.change(cAge, { target: { value: '30s' } })
    fireEvent.change(cSortKey, { target: { value: 'name' } })
    fireEvent.change(cSortDir, { target: { value: 'desc' } })
    expect(cSearch.value).toBe(SYNTHETIC_PII_EMAIL)
    expect(cCity.value).toBe('서울')
    expect(cAge.value).toBe('30s')
    expect(cSortKey.value).toBe('name')
    expect(cSortDir.value).toBe('desc')
    expect(within(ct).getByRole('status').textContent).toContain(
      '전체 2건 중 1건 표시',
    )

    fireEvent.click(within(ct).getByRole('button', { name: '검색 조건 초기화' }))
    expect(cSearch.value).toBe('')
    expect(cCity.value).toBe('')
    expect(cAge.value).toBe('all')
    expect(cSortKey.value).toBe('id')
    expect(cSortDir.value).toBe('asc')
    expect(within(ct).getByRole('status').textContent).toContain(
      '전체 2건 중 2건 표시',
    )
    r1.unmount()

    // 2. 상품 페이지 (검색 + 최소/최대 가격/재고 필터 + 정렬 기준/방향 + 초기화)
    getController().reset()
    const r2 = render(
      <ProductList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('products_practice', piiProducts)
    const pt = screen.getByRole('region', { name: '상품 검색 및 정렬 조건' })
    const pSearch = within(pt).getByLabelText('상품명 검색')
    const pMin = within(pt).getByLabelText('최소 가격(원)')
    const pMax = within(pt).getByLabelText('최대 가격(원)')
    const pStock = within(pt).getByLabelText('재고 상태')
    const pSortKey = within(pt).getByLabelText('정렬 기준')
    const pSortDir = within(pt).getByLabelText('정렬 방향')

    fireEvent.change(pSearch, { target: { value: SYNTHETIC_PII_PRODUCT } })
    fireEvent.change(pMin, { target: { value: '10000' } })
    fireEvent.change(pMax, { target: { value: '60000' } })
    fireEvent.change(pStock, { target: { value: 'in_stock' } })
    fireEvent.change(pSortKey, { target: { value: 'price' } })
    fireEvent.change(pSortDir, { target: { value: 'desc' } })
    expect(pSearch.value).toBe(SYNTHETIC_PII_PRODUCT)
    expect(pMin.value).toBe('10000')
    expect(pMax.value).toBe('60000')
    expect(pStock.value).toBe('in_stock')
    expect(pSortKey.value).toBe('price')
    expect(pSortDir.value).toBe('desc')
    expect(within(pt).getByRole('status').textContent).toContain(
      '전체 2건 중 1건 표시',
    )

    fireEvent.click(within(pt).getByRole('button', { name: '검색 조건 초기화' }))
    expect(pSearch.value).toBe('')
    expect(pMin.value).toBe('')
    expect(pMax.value).toBe('')
    expect(pStock.value).toBe('all')
    expect(pSortKey.value).toBe('id')
    expect(pSortDir.value).toBe('asc')
    expect(within(pt).getByRole('status').textContent).toContain(
      '전체 2건 중 2건 표시',
    )
    r2.unmount()

    // 3. 주문 페이지 (검색 + 시작/종료일/상품 필터 + 정렬 기준/방향 + 초기화)
    getController().reset()
    const r3 = render(
      <OrderList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('orders_practice', piiOrders)
    const ot = screen.getByRole('region', { name: '주문 검색 및 정렬 조건' })
    const oSearch = within(ot).getByLabelText('주문 검색')
    const oStart = within(ot).getByLabelText('주문 시작일')
    const oEnd = within(ot).getByLabelText('주문 종료일')
    const oProd = within(ot).getByLabelText('상품 필터')
    const oSortKey = within(ot).getByLabelText('정렬 기준')
    const oSortDir = within(ot).getByLabelText('정렬 방향')

    fireEvent.change(oSearch, { target: { value: SYNTHETIC_PII_NAME } })
    fireEvent.change(oStart, { target: { value: '2026-01-22' } })
    fireEvent.change(oEnd, { target: { value: '2026-01-22' } })
    fireEvent.change(oProd, { target: { value: SYNTHETIC_PII_PRODUCT } })
    fireEvent.change(oSortKey, { target: { value: 'quantity' } })
    fireEvent.change(oSortDir, { target: { value: 'desc' } })
    expect(oSearch.value).toBe(SYNTHETIC_PII_NAME)
    expect(oStart.value).toBe('2026-01-22')
    expect(oEnd.value).toBe('2026-01-22')
    expect(oProd.value).toBe(SYNTHETIC_PII_PRODUCT)
    expect(oSortKey.value).toBe('quantity')
    expect(oSortDir.value).toBe('desc')
    expect(within(ot).getByRole('status').textContent).toContain(
      '전체 2건 중 1건 표시',
    )

    fireEvent.click(within(ot).getByRole('button', { name: '검색 조건 초기화' }))
    expect(oSearch.value).toBe('')
    expect(oStart.value).toBe('')
    expect(oEnd.value).toBe('')
    expect(oProd.value).toBe('')
    expect(oSortKey.value).toBe('id')
    expect(oSortDir.value).toBe('asc')
    expect(within(ot).getByRole('status').textContent).toContain(
      '전체 2건 중 2건 표시',
    )
    r3.unmount()

    const allArgsText = [
      ...logSpy.mock.calls,
      ...infoSpy.mock.calls,
      ...warnSpy.mock.calls,
      ...debugSpy.mock.calls,
    ]
      .flat()
      .map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg)))
      .join(' ')

    expect(allArgsText).not.toContain(SYNTHETIC_PII_NAME)
    expect(allArgsText).not.toContain(SYNTHETIC_PII_EMAIL)
    expect(allArgsText).not.toContain(SYNTHETIC_PII_PRODUCT)
  })
})

describe('V4.0 횡단 접근성 및 DOM 배치 시험 (A11Y-Q-01 ~ A11Y-Q-02)', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('A11Y-Q-01: 고객·상품·주문 3개 페이지 모든 검색·필터·정렬 컨트롤의 명시적 label, 형식 힌트, aria-live 상태 및 오류 시 aria-invalid 연결을 검증한다 [V4-CUS-05, V4-PRD-05, V4-ORD-04, UI-CL-03, UI-CL-04, RV-13B-02]', async () => {
    const controller = getController()

    // 1. 고객 페이지 (전 5개 컨트롤 명시적 label + aria-live="polite" 상태)
    const r1 = render(
      <CustomerList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('customers_practice', MOCK_FIXTURES.customers)
    const ct = screen.getByRole('region', { name: '고객 검색 및 정렬 조건' })
    expect(within(ct).getByLabelText('고객 검색')).not.toBeNull()
    expect(within(ct).getByLabelText('지역 필터')).not.toBeNull()
    expect(within(ct).getByLabelText('연령 필터')).not.toBeNull()
    expect(within(ct).getByLabelText('정렬 기준')).not.toBeNull()
    expect(within(ct).getByLabelText('정렬 방향')).not.toBeNull()
    expect(within(ct).getByRole('status').getAttribute('aria-live')).toBe(
      'polite',
    )
    r1.unmount()

    // 2. 상품 페이지 (전 6개 컨트롤 명시적 label + aria-live + 개별 필드 오류 aria-invalid/aria-describedby 실제 DOM ID + 단일 role=alert, RV-13F1-05)
    controller.reset()
    const r2 = render(
      <ProductList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('products_practice', MOCK_FIXTURES.products)
    const pt = screen.getByRole('region', { name: '상품 검색 및 정렬 조건' })
    const minPrice = within(pt).getByLabelText('최소 가격(원)')
    const maxPrice = within(pt).getByLabelText('최대 가격(원)')
    expect(within(pt).getByLabelText('상품명 검색')).not.toBeNull()
    expect(maxPrice).not.toBeNull()
    expect(within(pt).getByLabelText('재고 상태')).not.toBeNull()
    expect(within(pt).getByLabelText('정렬 기준')).not.toBeNull()
    expect(within(pt).getByLabelText('정렬 방향')).not.toBeNull()
    expect(within(pt).getByRole('status').getAttribute('aria-live')).toBe(
      'polite',
    )

    fireEvent.change(minPrice, { target: { value: 'abc' } })
    expect(minPrice.getAttribute('aria-invalid')).toBe('true')
    const minDescIds = (minPrice.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter(Boolean)
    expect(minDescIds).toContain('product-min-price-error')
    expect(document.getElementById('product-min-price-error')).not.toBeNull()
    const prodAlerts1 = screen.getAllByRole('alert')
    expect(prodAlerts1).toHaveLength(1)
    expect(prodAlerts1[0].getAttribute('aria-live')).toBe('assertive')

    fireEvent.change(maxPrice, { target: { value: 'xyz' } })
    expect(maxPrice.getAttribute('aria-invalid')).toBe('true')
    const maxDescIds = (maxPrice.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter(Boolean)
    expect(maxDescIds).toContain('product-max-price-error')
    expect(document.getElementById('product-max-price-error')).not.toBeNull()
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    r2.unmount()

    // 3. 주문 페이지 (전 6개 컨트롤 명시적 label + aria-live + 형식 힌트 ID 보존 + 오류 시 다중 aria-describedby 실제 DOM ID + 단일 role=alert, RV-13F1-05)
    controller.reset()
    const r3 = render(
      <OrderList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    await fetchTableAndResolve('orders_practice', MOCK_FIXTURES.orders)
    const ot = screen.getByRole('region', { name: '주문 검색 및 정렬 조건' })
    const startInput = within(ot).getByLabelText('주문 시작일')
    const endInput = within(ot).getByLabelText('주문 종료일')
    expect(within(ot).getByLabelText('주문 검색')).not.toBeNull()
    expect(within(ot).getByLabelText('상품 필터')).not.toBeNull()
    expect(endInput).not.toBeNull()
    expect(within(ot).getByLabelText('정렬 기준')).not.toBeNull()
    expect(within(ot).getByLabelText('정렬 방향')).not.toBeNull()
    expect(within(ot).getByRole('status').getAttribute('aria-live')).toBe(
      'polite',
    )
    expect(document.getElementById('order-date-hint')).not.toBeNull()
    expect(
      (startInput.getAttribute('aria-describedby') ?? '').split(/\s+/),
    ).toContain('order-date-hint')
    expect(
      (endInput.getAttribute('aria-describedby') ?? '').split(/\s+/),
    ).toContain('order-date-hint')

    fireEvent.change(startInput, { target: { value: '2025-02-29' } })
    expect(startInput.getAttribute('aria-invalid')).toBe('true')
    const startDescIds = (startInput.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter(Boolean)
    expect(startDescIds).toContain('order-date-hint')
    expect(startDescIds).toContain('order-start-date-error')
    expect(document.getElementById('order-start-date-error')).not.toBeNull()
    const orderAlerts = screen.getAllByRole('alert')
    expect(orderAlerts).toHaveLength(1)
    expect(orderAlerts[0].getAttribute('aria-live')).toBe('assertive')
    r3.unmount()
  })

  it('A11Y-Q-02: 고객·상품·주문 3개 페이지 모두에서 .query-toolbar가 .table-scroll 외부 상단에 배치됨(.api-meta-bar -> .query-toolbar -> .table-scroll)을 검증한다 [V4-COM-11, AF-13BR-04, RSK-V3-01, RSK-V3-02]', async () => {
    const controller = getController()
    const pages = [
      {
        el: (
          <CustomerList
            sessionVersion={1}
            getCurrentSessionVersion={() => 1}
            disabled={false}
          />
        ),
        table: 'customers_practice',
        rows: MOCK_FIXTURES.customers,
      },
      {
        el: (
          <ProductList
            sessionVersion={1}
            getCurrentSessionVersion={() => 1}
            disabled={false}
          />
        ),
        table: 'products_practice',
        rows: MOCK_FIXTURES.products,
      },
      {
        el: (
          <OrderList
            sessionVersion={1}
            getCurrentSessionVersion={() => 1}
            disabled={false}
          />
        ),
        table: 'orders_practice',
        rows: MOCK_FIXTURES.orders,
      },
    ]

    for (const p of pages) {
      controller.reset()
      const { container, unmount } = render(p.el)
      await fetchTableAndResolve(p.table, p.rows)

      const metaBar = container.querySelector('.api-meta-bar')
      const toolbar = container.querySelector('.query-toolbar')
      const tableScroll = container.querySelector('.table-scroll')

      expect(metaBar).not.toBeNull()
      expect(toolbar).not.toBeNull()
      expect(tableScroll).not.toBeNull()
      expect(tableScroll.contains(toolbar)).toBe(false)
      expect(
        (metaBar.compareDocumentPosition(toolbar) &
          Node.DOCUMENT_POSITION_FOLLOWING) !==
          0,
      ).toBe(true)
      expect(
        (toolbar.compareDocumentPosition(tableScroll) &
          Node.DOCUMENT_POSITION_FOLLOWING) !==
          0,
      ).toBe(true)
      unmount()
    }
  })
})
