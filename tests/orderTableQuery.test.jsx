import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import {
  MOCK_FIXTURES,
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
 * 객체와 배열을 재귀적으로 동결한다. (원본 배열·행 객체 불변성 검증용)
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
 * 중첩 배열·객체 비교를 위한 깊은 복사 스냅샷을 생성한다.
 *
 * @template T
 * @param {T} value
 * @returns {T}
 */
function cloneSnapshot(value) {
  return structuredClone(value)
}

/**
 * 실제 OrderList 컴포넌트를 렌더링한다.
 *
 * @param {{
 *   sessionVersion?: number,
 *   getCurrentSessionVersion?: () => number,
 *   disabled?: boolean
 * }} [props]
 */
function renderOrderList(props = {}) {
  const sessionVersion = props.sessionVersion ?? 1
  const getCurrentSessionVersion =
    props.getCurrentSessionVersion ?? (() => sessionVersion)
  const disabled = props.disabled ?? false

  return render(
    <OrderList
      sessionVersion={sessionVersion}
      getCurrentSessionVersion={getCurrentSessionVersion}
      disabled={disabled}
    />,
  )
}

/**
 * OrderList의 "데이터 조회" 버튼을 클릭하고 모의 주문 응답을 완료시킨다.
 *
 * @param {Array<object>} rows
 */
async function fetchOrdersAndResolve(rows) {
  const controller = getController()
  const beforeCount =
    controller.getPendingSelectRequests('orders_practice').length
  fireEvent.click(screen.getByRole('button', { name: '데이터 조회' }))

  const pending = controller.getPendingSelectRequests('orders_practice')
  expect(pending).toHaveLength(beforeCount + 1)

  await act(async () => {
    pending[pending.length - 1].deferred.resolve({
      data: rows,
      error: null,
    })
  })
}

/**
 * OrderList의 "데이터 새로고침" 버튼을 클릭하고 모의 주문 응답을 완료시킨다.
 *
 * @param {{ data?: Array<object> | null, error?: object | null }} payload
 */
async function refreshOrdersAndResolve(payload) {
  const controller = getController()
  const beforeCount =
    controller.getPendingSelectRequests('orders_practice').length
  fireEvent.click(screen.getByRole('button', { name: '데이터 새로고침' }))

  const pending = controller.getPendingSelectRequests('orders_practice')
  expect(pending).toHaveLength(beforeCount + 1)

  await act(async () => {
    pending[pending.length - 1].deferred.resolve(payload)
  })
}

/**
 * 현재 주문 테이블 tbody의 각 행 첫 번째 셀(주문 ID) 텍스트 배열을 반환한다.
 *
 * @returns {string[]}
 */
function getVisibleOrderIds() {
  const table = screen.getByRole('table')
  const rows = within(table).getAllByRole('row').slice(1)
  return rows.map((row) =>
    within(row).getAllByRole('cell')[0].textContent.trim(),
  )
}

/**
 * 주문 검색·필터·정렬 툴바 region 요소를 조회한다.
 *
 * @returns {HTMLElement}
 */
function getOrderToolbar() {
  return screen.getByRole('region', { name: '주문 검색 및 정렬 조건' })
}

/**
 * 주문 페이지 기본 합성 픽스처 (실제 개인정보·운영 데이터 미사용).
 */
const SYNTHETIC_ORDERS = deepFreeze([
  {
    id: 501,
    quantity: 2,
    ordered_at: '2026-01-20T14:59:59Z', // KST 2026-01-20 23:59:59
    customer: { name: '김합성' },
    product: { product_name: 'Alpha 키보드', price: 50000 },
  },
  {
    id: 502,
    quantity: 5,
    ordered_at: '2026-01-20T15:00:00Z', // KST 2026-01-21 00:00:00
    customer: { name: 'BetaUser' },
    product: { product_name: '무선 마우스', price: 20000 },
  },
  {
    id: 503,
    quantity: 1,
    ordered_at: '2026-01-21T14:59:59Z', // KST 2026-01-21 23:59:59
    customer: { name: '박주문' },
    product: { product_name: 'Alpha 키보드', price: 50000 },
  },
  {
    id: 504,
    quantity: 3,
    ordered_at: '2026-01-21T15:00:00Z', // KST 2026-01-22 00:00:00
    customer: { name: '이테스트' },
    product: { product_name: '스탠드', price: 30000 },
  },
])

describe('OrderList 검색·필터·정렬 승인 통합 시험 (ORD-Q-01 ~ ORD-Q-13)', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('ORD-Q-01: 고객명·상품명 통합 부분 검색에서 앞뒤 공백 제거·대소문자 무시·한글 NFC/NFD 정규화 및 관계 누락(null) 행 무예외 처리를 검증한다 [V4-ORD-01, V4-COM-03, V4-COM-04, V4-COM-05, V4-COM-06]', async () => {
    const controller = getController()
    const nfdCustomer = '\u1100\u1161\u1102\u1161 고객'
    const nfcCustomer = '가나 고객'
    expect(nfdCustomer).not.toBe(nfcCustomer)
    expect(nfdCustomer.normalize('NFC')).toBe(nfcCustomer)

    const nfdProduct = '\u1100\u1161\u1107\u1161\u11BC 프로'
    const nfcProduct = '가방 프로'
    expect(nfdProduct).not.toBe(nfcProduct)
    expect(nfdProduct.normalize('NFC')).toBe(nfcProduct)

    const searchFixtures = deepFreeze([
      {
        id: 511,
        quantity: 2,
        ordered_at: '2026-01-10T01:00:00Z',
        customer: { name: nfdCustomer },
        product: { product_name: 'Alpha 키보드', price: 50000 },
      },
      {
        id: 512,
        quantity: 1,
        ordered_at: '2026-01-11T01:00:00Z',
        customer: { name: 'BetaBuyer' },
        product: { product_name: nfdProduct, price: 30000 },
      },
      {
        id: 513,
        quantity: 3,
        ordered_at: '2026-01-12T01:00:00Z',
        customer: null,
        product: null,
      },
    ])

    renderOrderList()
    await fetchOrdersAndResolve(searchFixtures)

    const beforeFrom = controller.mocks.from.mock.calls.length
    const beforeSelect =
      controller.getPendingSelectRequests('orders_practice').length

    const toolbar = getOrderToolbar()
    const searchInput = within(toolbar).getByLabelText('주문 검색')
    expect(searchInput.id).toBe('order-search-input')
    expect(searchInput.getAttribute('type')).toBe('search')

    // 고객명 NFC 검색으로 NFD 고객명 매칭
    fireEvent.change(searchInput, { target: { value: '  가나  ' } })
    expect(getVisibleOrderIds()).toEqual(['511'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 3건 중 1건 표시',
    )

    // 고객명 영문 대소문자 무시 검색
    fireEvent.change(searchInput, { target: { value: '  bEtAbUyEr ' } })
    expect(getVisibleOrderIds()).toEqual(['512'])

    // 상품명 NFC 검색으로 NFD 상품명 매칭 (관계 누락 null 행 무예외 제외)
    fireEvent.change(searchInput, { target: { value: '가방' } })
    expect(getVisibleOrderIds()).toEqual(['512'])

    // 상품명 영문 대소문자 무시 검색
    fireEvent.change(searchInput, { target: { value: 'ALPHA' } })
    expect(getVisibleOrderIds()).toEqual(['511'])

    // 공백 전용 입력 시 전체 복원 (관계 누락 513 포함)
    fireEvent.change(searchInput, { target: { value: '   ' } })
    expect(getVisibleOrderIds()).toEqual(['511', '512', '513'])

    expect(controller.mocks.from.mock.calls.length).toBe(beforeFrom)
    expect(
      controller.getPendingSelectRequests('orders_practice').length,
    ).toBe(beforeSelect)
  })

  it('ORD-Q-02: 상품명 드롭다운 필터의 normalizeOptionValue 대소문자 보존·NFC/공백 중복 제거·결정적 정렬 및 null 상품 제외를 검증한다 [V4-ORD-02, RV-13B-07]', async () => {
    const nfdBag = '\u1100\u1161\u1107\u1161\u11BC'
    const nfcBag = '가방'
    expect(nfdBag).not.toBe(nfcBag)

    const optionFixtures = deepFreeze([
      {
        id: 521,
        quantity: 1,
        ordered_at: '2026-01-10T01:00:00Z',
        customer: { name: '고객1' },
        product: { product_name: 'Model-a', price: 10000 },
      },
      {
        id: 522,
        quantity: 2,
        ordered_at: '2026-01-11T01:00:00Z',
        customer: { name: '고객2' },
        product: { product_name: '  Model-A  ', price: 20000 },
      },
      {
        id: 523,
        quantity: 1,
        ordered_at: '2026-01-12T01:00:00Z',
        customer: { name: '고객3' },
        product: { product_name: 'Model-A', price: 20000 },
      },
      {
        id: 524,
        quantity: 1,
        ordered_at: '2026-01-13T01:00:00Z',
        customer: { name: '고객4' },
        product: { product_name: nfdBag, price: 30000 },
      },
      {
        id: 525,
        quantity: 1,
        ordered_at: '2026-01-14T01:00:00Z',
        customer: { name: '고객5' },
        product: { product_name: nfcBag, price: 30000 },
      },
      {
        id: 526,
        quantity: 1,
        ordered_at: '2026-01-15T01:00:00Z',
        customer: { name: '고객6' },
        product: null,
      },
    ])

    renderOrderList()
    await fetchOrdersAndResolve(optionFixtures)

    const toolbar = getOrderToolbar()
    const productSelect = within(toolbar).getByLabelText('상품 필터')
    expect(productSelect.id).toBe('order-product-filter')

    // 대소문자 보존 + 공백/NFC 중복 제거 + 결정적 정렬 (DCR-13C2-01 + UTF-16 code-unit 2차 정렬)
    const optionValues = Array.from(productSelect.options).map((o) => o.value)
    expect(optionValues).toEqual(['', 'Model-A', 'Model-a', '가방'])

    // 'Model-A' 선택 시 대소문자 일치 행(522, 523)만 포함, 'Model-a'(521) 미매칭
    fireEvent.change(productSelect, { target: { value: 'Model-A' } })
    expect(getVisibleOrderIds()).toEqual(['522', '523'])

    // 'Model-a' 선택 시 521만 포함
    fireEvent.change(productSelect, { target: { value: 'Model-a' } })
    expect(getVisibleOrderIds()).toEqual(['521'])

    // NFC '가방' 선택 시 NFD(524) 및 NFC(525) 모두 포함, null(526) 제외
    fireEvent.change(productSelect, { target: { value: '가방' } })
    expect(getVisibleOrderIds()).toEqual(['524', '525'])

    // 전체 상품('') 복귀 시 6건 전체 복원
    fireEvent.change(productSelect, { target: { value: '' } })
    expect(getVisibleOrderIds()).toEqual([
      '521',
      '522',
      '523',
      '524',
      '525',
      '526',
    ])
  })

  it('ORD-Q-03: UTC 자정 전후 주문 데이터와 윤년·null 일시에 대해 KST(Asia/Seoul) 시작일·종료일 포함 범위 필터가 오차 0건으로 동작함을 검증한다 [V4-ORD-02, RV-13B-01, RV-13B-02]', async () => {
    const dateFixtures = deepFreeze([
      {
        id: 531,
        quantity: 1,
        ordered_at: '2024-02-28T15:00:00Z', // KST 2024-02-29 00:00:00 (윤년)
        customer: { name: '윤년고객' },
        product: { product_name: '윤년상품', price: 10000 },
      },
      {
        id: 532,
        quantity: 2,
        ordered_at: '2026-01-20T14:59:59Z', // KST 2026-01-20 23:59:59
        customer: { name: '자정직전' },
        product: { product_name: '키보드', price: 50000 },
      },
      {
        id: 533,
        quantity: 3,
        ordered_at: '2026-01-20T15:00:00Z', // KST 2026-01-21 00:00:00
        customer: { name: '자정정각' },
        product: { product_name: '키보드', price: 50000 },
      },
      {
        id: 534,
        quantity: 1,
        ordered_at: '2026-01-21T14:59:59Z', // KST 2026-01-21 23:59:59
        customer: { name: '21일말' },
        product: { product_name: '마우스', price: 20000 },
      },
      {
        id: 535,
        quantity: 1,
        ordered_at: '2026-01-21T15:00:00Z', // KST 2026-01-22 00:00:00
        customer: { name: '22일초' },
        product: { product_name: '마우스', price: 20000 },
      },
      {
        id: 536,
        quantity: 1,
        ordered_at: null,
        customer: { name: '일시누락' },
        product: { product_name: '스탠드', price: 15000 },
      },
      {
        id: 537,
        quantity: 1,
        ordered_at: 'not-a-valid-timestamp',
        customer: { name: '일시비정상' },
        product: { product_name: '스탠드', price: 15000 },
      },
    ])

    renderOrderList()
    await fetchOrdersAndResolve(dateFixtures)

    const toolbar = getOrderToolbar()
    const startInput = within(toolbar).getByLabelText('주문 시작일')
    const endInput = within(toolbar).getByLabelText('주문 종료일')

    expect(startInput.id).toBe('order-start-date')
    expect(endInput.id).toBe('order-end-date')
    expect(startInput.getAttribute('type')).toBe('text')
    expect(endInput.getAttribute('type')).toBe('text')
    expect(startInput.getAttribute('inputmode')).toBe('numeric')
    expect(endInput.getAttribute('inputmode')).toBe('numeric')
    expect(startInput.getAttribute('placeholder')).toBe('YYYY-MM-DD')
    expect(endInput.getAttribute('placeholder')).toBe('YYYY-MM-DD')
    expect(startInput.getAttribute('maxlength')).toBe('10')
    expect(endInput.getAttribute('maxlength')).toBe('10')
    expect(startInput.getAttribute('autocomplete')).toBe('off')
    expect(endInput.getAttribute('autocomplete')).toBe('off')
    expect(document.getElementById('order-date-hint')).not.toBeNull()

    // 동일 시작일·종료일 (KST 2026-01-21) -> 533, 534만 포함 (UTC 경계 오차 0건, null/비정상 제외)
    fireEvent.change(startInput, { target: { value: '2026-01-21' } })
    fireEvent.change(endInput, { target: { value: '2026-01-21' } })
    expect(getVisibleOrderIds()).toEqual(['533', '534'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 7건 중 2건 표시',
    )

    // 시작일 단독 (2026-01-21 이상 -> 533, 534, 535)
    fireEvent.change(endInput, { target: { value: '' } })
    expect(getVisibleOrderIds()).toEqual(['533', '534', '535'])

    // 종료일 단독 (2026-01-20 이하 -> 531, 532)
    fireEvent.change(startInput, { target: { value: '' } })
    fireEvent.change(endInput, { target: { value: '2026-01-20' } })
    expect(getVisibleOrderIds()).toEqual(['531', '532'])

    // 윤년 2024-02-29 단독 일치 -> 531
    fireEvent.change(startInput, { target: { value: '2024-02-29' } })
    fireEvent.change(endInput, { target: { value: '2024-02-29' } })
    expect(getVisibleOrderIds()).toEqual(['531'])

    // 빈 입력 복원 시 null·비정상 일시 포함 전체 7건 복귀
    fireEvent.change(startInput, { target: { value: '' } })
    fireEvent.change(endInput, { target: { value: '' } })
    expect(getVisibleOrderIds()).toEqual([
      '531',
      '532',
      '533',
      '534',
      '535',
      '536',
      '537',
    ])
  })

  it('ORD-Q-04A: type=text 주문일에 2025-02-29/2026-02-30/0000-01-01 입력 시 원시값 보존, 단일 role=alert 오류, aria-invalid/다중 aria-describedby 연결 및 테이블 숨김을 검증한다 [V4-ORD-02, RV-13B-01, RV-13B-02, UI-CL-03]', async () => {
    renderOrderList()
    await fetchOrdersAndResolve(SYNTHETIC_ORDERS)

    const toolbar = getOrderToolbar()
    const startInput = within(toolbar).getByLabelText('주문 시작일')

    for (const invalidDate of ['2025-02-29', '2026-02-30', '0000-01-01']) {
      fireEvent.change(startInput, { target: { value: invalidDate } })
      expect(startInput.value).toBe(invalidDate)
      expect(startInput.getAttribute('aria-invalid')).toBe('true')

      const describedBy = (
        startInput.getAttribute('aria-describedby') ?? ''
      ).split(/\s+/)
      expect(describedBy).toContain('order-date-hint')
      expect(describedBy).toContain('order-start-date-error')

      const fieldErr = document.getElementById('order-start-date-error')
      expect(fieldErr).not.toBeNull()
      expect(fieldErr.textContent).toContain('존재하지 않는 날짜')

      const alerts = screen.getAllByRole('alert')
      expect(alerts).toHaveLength(1)
      expect(alerts[0].getAttribute('aria-live')).toBe('assertive')
      expect(alerts[0].textContent).toContain('존재하지 않는 날짜')

      expect(within(toolbar).getByRole('status').textContent).toContain(
        '전체 4건 (필터 입력 오류 확인 필요)',
      )
      expect(screen.queryByRole('table')).toBeNull()
      expect(
        screen.getByText('입력한 필터 조건을 확인해 주세요.'),
      ).not.toBeNull()
      expect(
        screen.queryByText('검색 및 필터 조건에 맞는 주문 데이터가 없습니다.'),
      ).toBeNull()
    }
  })

  it('ORD-Q-04B: 잘못된 날짜 형식(2026/01/20) 및 동시 시작·종료일 오류 표시와 빈 문자열 필터 해제 시 오류 즉시 소거 및 테이블 복귀를 검증한다 [V4-ORD-02, RV-13B-02, UI-CL-03]', async () => {
    renderOrderList()
    await fetchOrdersAndResolve(SYNTHETIC_ORDERS)

    const toolbar = getOrderToolbar()
    const startInput = within(toolbar).getByLabelText('주문 시작일')
    const endInput = within(toolbar).getByLabelText('주문 종료일')

    // 잘못된 형식 입력 ('2026/01/20')
    fireEvent.change(startInput, { target: { value: '2026/01/20' } })
    expect(startInput.value).toBe('2026/01/20')
    expect(startInput.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.getByRole('alert').textContent).toContain('YYYY-MM-DD')
    expect(screen.queryByRole('table')).toBeNull()

    // 시작일·종료일 동시 오류 -> 단일 role=alert 내 2건 ul/li 순서 보존
    fireEvent.change(endInput, { target: { value: '2026-1-5' } })
    expect(endInput.getAttribute('aria-invalid')).toBe('true')
    const endDescribedBy = (
      endInput.getAttribute('aria-describedby') ?? ''
    ).split(/\s+/)
    expect(endDescribedBy).toContain('order-date-hint')
    expect(endDescribedBy).toContain('order-end-date-error')

    const alertsBoth = screen.getAllByRole('alert')
    expect(alertsBoth).toHaveLength(1)
    expect(within(alertsBoth[0]).getAllByRole('listitem')).toHaveLength(2)

    // 빈 문자열로 필터 해제 시 오류 즉시 소거 및 테이블 복귀
    fireEvent.change(startInput, { target: { value: '' } })
    fireEvent.change(endInput, { target: { value: '' } })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(startInput.getAttribute('aria-invalid')).toBeNull()
    expect(endInput.getAttribute('aria-invalid')).toBeNull()
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 4건 중 4건 표시',
    )
    expect(getVisibleOrderIds()).toEqual(['501', '502', '503', '504'])
  })

  it('ORD-Q-05: startDate > endDate 역전 입력 시 원시값 보존, 승인 범위 오류 문구, 단일 role=alert, 테이블 숨김 및 수정 후 복원을 검증한다 [V4-ORD-02, RV-13B-02, UI-CL-03]', async () => {
    renderOrderList()
    await fetchOrdersAndResolve(SYNTHETIC_ORDERS)

    const toolbar = getOrderToolbar()
    const startInput = within(toolbar).getByLabelText('주문 시작일')
    const endInput = within(toolbar).getByLabelText('주문 종료일')

    fireEvent.change(startInput, { target: { value: '2026-01-25' } })
    fireEvent.change(endInput, { target: { value: '2026-01-20' } })

    expect(startInput.value).toBe('2026-01-25')
    expect(endInput.value).toBe('2026-01-20')

    const alerts = screen.getAllByRole('alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0].getAttribute('aria-live')).toBe('assertive')
    expect(alerts[0].textContent).toContain(
      '주문 시작일은 종료일보다 늦을 수 없습니다.',
    )
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 4건 (필터 입력 오류 확인 필요)',
    )
    expect(screen.queryByRole('table')).toBeNull()
    expect(
      screen.getByText('입력한 필터 조건을 확인해 주세요.'),
    ).not.toBeNull()

    // 정상 범위로 수정 시 오류 해제 및 일치 행(KST 2026-01-21: 502, 503) 복원
    fireEvent.change(startInput, { target: { value: '2026-01-21' } })
    fireEvent.change(endInput, { target: { value: '2026-01-21' } })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(getVisibleOrderIds()).toEqual(['502', '503'])
  })

  it('ORD-Q-06A: 주문일 시간순(마이크로초 동률 ID 오름차순 포함) 및 양의 안전 정수 주문 수량 오름/내림 정렬과 원본 깊은 불변성을 검증한다 [V4-ORD-03A, V4-COM-02, V4-COM-07, V4-COM-08, RV-13B-03, RV-13B-05, RV-13B-06]', async () => {
    const sortFixtures = deepFreeze([
      {
        id: 615,
        quantity: 5,
        ordered_at: '2026-01-20T05:00:00.123999Z',
        customer: { name: '고객A' },
        product: { product_name: '상품A', price: 10000 },
      },
      {
        id: 612,
        quantity: 2,
        ordered_at: '2026-01-20T05:00:00.123001Z', // 615와 ms 동률 -> ID asc (612 -> 615)
        customer: { name: '고객B' },
        product: { product_name: '상품B', price: 20000 },
      },
      {
        id: 614,
        quantity: 2, // 612와 수량 동률 -> ID asc (612 -> 614)
        ordered_at: '2026-01-19T01:00:00Z',
        customer: { name: '고객C' },
        product: { product_name: '상품C', price: 30000 },
      },
      {
        id: 611,
        quantity: 10,
        ordered_at: null, // 누락 일시 -> asc/desc 모두 최하단
        customer: { name: '고객D' },
        product: { product_name: '상품D', price: 40000 },
      },
    ])
    const beforeSnapshot = cloneSnapshot(sortFixtures)

    renderOrderList()
    await fetchOrdersAndResolve(sortFixtures)

    const toolbar = getOrderToolbar()
    const sortKeySelect = within(toolbar).getByLabelText('정렬 기준')
    const sortDirSelect = within(toolbar).getByLabelText('정렬 방향')

    // 기본 id asc
    expect(getVisibleOrderIds()).toEqual(['611', '612', '614', '615'])

    // orderedAt asc: 614(19일) -> 612/615(20일 123ms 동률 ID asc) -> 611(null 최하단)
    fireEvent.change(sortKeySelect, { target: { value: 'orderedAt' } })
    fireEvent.change(sortDirSelect, { target: { value: 'asc' } })
    expect(getVisibleOrderIds()).toEqual(['614', '612', '615', '611'])

    // orderedAt desc: 612/615(동률 시 보조 ID asc: 612 -> 615) -> 614 -> 611(null 최하단)
    fireEvent.change(sortDirSelect, { target: { value: 'desc' } })
    expect(getVisibleOrderIds()).toEqual(['612', '615', '614', '611'])

    // quantity asc: 2(동률 ID asc: 612 -> 614) -> 5(615) -> 10(611)
    fireEvent.change(sortKeySelect, { target: { value: 'quantity' } })
    fireEvent.change(sortDirSelect, { target: { value: 'asc' } })
    expect(getVisibleOrderIds()).toEqual(['612', '614', '615', '611'])

    // quantity desc: 10(611) -> 5(615) -> 2(동률 ID asc: 612 -> 614)
    fireEvent.change(sortDirSelect, { target: { value: 'desc' } })
    expect(getVisibleOrderIds()).toEqual(['611', '615', '612', '614'])

    expect(sortFixtures).toEqual(beforeSnapshot)
  })

  it('ORD-Q-06B: 업무상 무효 주문 수량(0, 음수, 비정수 소수 1.5, null)이 주문 수량 정렬 오름·내림차순 모두에서 최하단에 고정 배치됨을 검증한다 [V4-ORD-03A, RV-13B-03]', async () => {
    const invalidQtyFixtures = deepFreeze([
      {
        id: 621,
        quantity: 0,
        ordered_at: '2026-01-10T01:00:00Z',
        customer: { name: '수량0' },
        product: { product_name: '상품1', price: 10000 },
      },
      {
        id: 622,
        quantity: 3,
        ordered_at: '2026-01-11T01:00:00Z',
        customer: { name: '정상3' },
        product: { product_name: '상품2', price: 10000 },
      },
      {
        id: 623,
        quantity: -1,
        ordered_at: '2026-01-12T01:00:00Z',
        customer: { name: '음수' },
        product: { product_name: '상품3', price: 10000 },
      },
      {
        id: 624,
        quantity: 1,
        ordered_at: '2026-01-13T01:00:00Z',
        customer: { name: '정상1' },
        product: { product_name: '상품4', price: 10000 },
      },
      {
        id: 625,
        quantity: 1.5,
        ordered_at: '2026-01-14T01:00:00Z',
        customer: { name: '소수' },
        product: { product_name: '상품5', price: 10000 },
      },
      {
        id: 626,
        quantity: null,
        ordered_at: '2026-01-15T01:00:00Z',
        customer: { name: '누락' },
        product: { product_name: '상품6', price: 10000 },
      },
    ])

    renderOrderList()
    await fetchOrdersAndResolve(invalidQtyFixtures)

    const toolbar = getOrderToolbar()
    const sortKeySelect = within(toolbar).getByLabelText('정렬 기준')
    const sortDirSelect = within(toolbar).getByLabelText('정렬 방향')

    // 양의 안전 정수(1, 3)만 상위, 무효 4건(621, 623, 625, 626)은 asc/desc 모두 최하단(ID asc)
    fireEvent.change(sortKeySelect, { target: { value: 'quantity' } })
    fireEvent.change(sortDirSelect, { target: { value: 'asc' } })
    expect(getVisibleOrderIds()).toEqual([
      '624',
      '622',
      '621',
      '623',
      '625',
      '626',
    ])

    fireEvent.change(sortDirSelect, { target: { value: 'desc' } })
    expect(getVisibleOrderIds()).toEqual([
      '622',
      '624',
      '621',
      '623',
      '625',
      '626',
    ])
  })

  it('ORD-Q-07: 주문 정렬 옵션 목록이 승인된 id/orderedAt/quantity 3종으로 한정되며 유보된 calculatedAmount(주문금액) 옵션이 미노출됨을 검증한다 [V4-ORD-03A, V4-ORD-03B, UI-CL-05]', async () => {
    renderOrderList()
    await fetchOrdersAndResolve(SYNTHETIC_ORDERS)

    const toolbar = getOrderToolbar()
    const sortKeySelect = within(toolbar).getByLabelText('정렬 기준')
    expect(sortKeySelect.id).toBe('order-sort-key')

    const values = Array.from(sortKeySelect.options).map((o) => o.value)
    const labels = Array.from(sortKeySelect.options).map((o) =>
      o.textContent.trim(),
    )

    expect(values).toEqual(['id', 'orderedAt', 'quantity'])
    expect(values).not.toContain('calculatedAmount')
    expect(labels.some((l) => l.includes('주문 금액') || l.includes('주문금액'))).toBe(
      false,
    )
  })

  it('ORD-Q-08: 검색·필터·정렬·필터 0건·입력 오류·초기화 전 구간에서 전체 주문 집계 수치·불완전 경고가 100% 불변이며 전체 조회 기준 안내가 별도 표시됨을 검증한다 [V4-ORD-06A, V4-ORD-06B, V4-ORD-06C, AF-13BR-03]', async () => {
    const summaryFixtures = deepFreeze([
      {
        id: 631,
        quantity: 2,
        ordered_at: '2026-01-20T01:00:00Z',
        customer: { name: '고객가' },
        product: { product_name: '키보드', price: 50000 }, // 100,000원
      },
      {
        id: 632,
        quantity: 3,
        ordered_at: '2026-01-21T01:00:00Z',
        customer: { name: '고객나' },
        product: { product_name: '마우스', price: 20000 }, // 60,000원
      },
      {
        id: 633,
        quantity: 1,
        ordered_at: '2026-01-22T01:00:00Z',
        customer: { name: '고객다' },
        product: null, // 금액 미확인 (불완전 합계 유도)
      },
    ])

    const { container } = renderOrderList()
    await fetchOrdersAndResolve(summaryFixtures)

    const toolbar = getOrderToolbar()
    const summarySection = container.querySelector('.order-summary-section')
    expect(summarySection).not.toBeNull()

    const initialSummaryText = summarySection.textContent
    // 기존 집계 수치 및 불완전 경고 보존 + 신규 전체 조회 결과 기준 안내 별도 존재
    expect(initialSummaryText).toContain('전체 주문 건수')
    expect(initialSummaryText).toContain('3건')
    expect(initialSummaryText).toContain('전체 주문 수량')
    expect(initialSummaryText).toContain('6개')
    expect(initialSummaryText).toContain('총 주문 금액 (현재 상품 가격 기준)')
    expect(initialSummaryText).toContain('160,000원')
    expect(initialSummaryText).toContain('불완전한 합계 주의')
    expect(initialSummaryText).toContain(
      '전체 조회 결과 기준 (검색·필터 조건과 무관)',
    )

    // 검색 적용
    fireEvent.change(within(toolbar).getByLabelText('주문 검색'), {
      target: { value: '고객가' },
    })
    expect(getVisibleOrderIds()).toEqual(['631'])
    expect(summarySection.textContent).toBe(initialSummaryText)

    // 상품 필터 + 정렬 적용
    fireEvent.change(within(toolbar).getByLabelText('주문 검색'), {
      target: { value: '' },
    })
    fireEvent.change(within(toolbar).getByLabelText('상품 필터'), {
      target: { value: '마우스' },
    })
    fireEvent.change(within(toolbar).getByLabelText('정렬 기준'), {
      target: { value: 'quantity' },
    })
    fireEvent.change(within(toolbar).getByLabelText('정렬 방향'), {
      target: { value: 'desc' },
    })
    expect(getVisibleOrderIds()).toEqual(['632'])
    expect(summarySection.textContent).toBe(initialSummaryText)

    // 필터 결과 0건 상태에서도 전체 집계 유지
    fireEvent.change(within(toolbar).getByLabelText('주문 검색'), {
      target: { value: '존재하지않는주문' },
    })
    expect(screen.queryByRole('table')).toBeNull()
    expect(container.querySelector('.order-summary-section')?.textContent).toBe(
      initialSummaryText,
    )

    // 유효하지 않은 날짜 오류 상태에서도 전체 집계 유지
    fireEvent.change(within(toolbar).getByLabelText('주문 시작일'), {
      target: { value: '2025-02-29' },
    })
    expect(container.querySelector('.order-summary-section')?.textContent).toBe(
      initialSummaryText,
    )

    // 초기화 후에도 전체 집계 불변
    fireEvent.click(
      within(toolbar).getByRole('button', { name: '검색 조건 초기화' }),
    )
    expect(container.querySelector('.order-summary-section')?.textContent).toBe(
      initialSummaryText,
    )
  })

  it('ORD-Q-09: 원본 0건(툴바·집계 미노출, V3 문구 보존)과 필터 결과 0건(전용 안내·초기화 버튼·전체 집계 카드 유지) UI의 엄격한 분리를 검증한다 [V4-ORD-04, V4-ORD-06A, V4-COM-09]', async () => {
    const { container } = renderOrderList()

    // 1. 원본 0건 응답
    await fetchOrdersAndResolve([])
    expect(
      screen.queryByRole('region', { name: '주문 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(container.querySelector('.order-summary-section')).toBeNull()
    expect(
      screen.getByText('조회된 주문 데이터가 없습니다. (0건)'),
    ).not.toBeNull()

    // 2. 정상 데이터 수신 후 필터 0건 유도
    await refreshOrdersAndResolve({ data: SYNTHETIC_ORDERS, error: null })
    const toolbar = getOrderToolbar()
    fireEvent.change(within(toolbar).getByLabelText('주문 검색'), {
      target: { value: '일치하지않는검색어' },
    })

    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 4건 중 0건 표시',
    )
    expect(screen.queryByRole('table')).toBeNull()
    expect(
      screen.queryByText('조회된 주문 데이터가 없습니다. (0건)'),
    ).toBeNull()
    // 전체 조회 기준 집계 카드는 필터 0건이어도 유지됨
    expect(container.querySelector('.order-summary-section')).not.toBeNull()

    const emptyNotice = screen.getByText(
      '검색 및 필터 조건에 맞는 주문 데이터가 없습니다.',
    )
    const emptyBox = emptyNotice.closest('.empty-result-box--filtered')
    expect(emptyBox).not.toBeNull()

    fireEvent.click(
      within(emptyBox).getByRole('button', { name: '검색 조건 초기화' }),
    )
    expect(getVisibleOrderIds()).toEqual(['501', '502', '503', '504'])
  })

  it('ORD-Q-10: 검색·필터·정렬·오류 상태에서도 기존 V3.0 주문 금액 산출 안내(현재 상품 가격 기준) 문구가 원문 그대로 유지됨을 검증한다 [V4-ORD-07]', async () => {
    const { container } = renderOrderList()
    await fetchOrdersAndResolve(SYNTHETIC_ORDERS)

    const criteriaNote = container.querySelector('.criteria-note')
    expect(criteriaNote).not.toBeNull()
    const beforeNoteText = criteriaNote.textContent

    expect(beforeNoteText).toContain('주문 금액 산출 안내:')
    expect(beforeNoteText).toContain('현재 등록된 상품 가격')
    expect(beforeNoteText).toContain('실제 주문 당시의 확정 가격이 아닙니다')

    const toolbar = getOrderToolbar()
    fireEvent.change(within(toolbar).getByLabelText('주문 검색'), {
      target: { value: 'Alpha' },
    })
    fireEvent.change(within(toolbar).getByLabelText('주문 시작일'), {
      target: { value: '2026-01-20' },
    })
    fireEvent.change(within(toolbar).getByLabelText('정렬 기준'), {
      target: { value: 'orderedAt' },
    })
    expect(container.querySelector('.criteria-note')?.textContent).toBe(
      beforeNoteText,
    )

    fireEvent.change(within(toolbar).getByLabelText('주문 시작일'), {
      target: { value: 'invalid-date' },
    })
    expect(container.querySelector('.criteria-note')?.textContent).toBe(
      beforeNoteText,
    )
  })

  it('ORD-Q-11: 복합 조건 활성 상태와 날짜 입력 오류 상태에서 초기화 클릭 시 전 조건·오류·전체 행 복원, 검색 포커스 복귀 및 추가 요청 0건을 검증한다 [V4-ORD-05, UI-CL-04, V4-COM-01]', async () => {
    const controller = getController()
    renderOrderList()
    await fetchOrdersAndResolve(SYNTHETIC_ORDERS)

    const beforeFrom = controller.mocks.from.mock.calls.length
    const beforeSelect =
      controller.getPendingSelectRequests('orders_practice').length

    const toolbar = getOrderToolbar()
    const searchInput = within(toolbar).getByLabelText('주문 검색')
    const productSelect = within(toolbar).getByLabelText('상품 필터')
    const startInput = within(toolbar).getByLabelText('주문 시작일')
    const endInput = within(toolbar).getByLabelText('주문 종료일')
    const sortKeySelect = within(toolbar).getByLabelText('정렬 기준')
    const sortDirSelect = within(toolbar).getByLabelText('정렬 방향')
    const resetButton = within(toolbar).getByRole('button', {
      name: '검색 조건 초기화',
    })

    expect(resetButton.matches(':disabled')).toBe(true)

    // Phase A: 복합 조건 활성 후 초기화
    fireEvent.change(searchInput, { target: { value: '김합성' } })
    fireEvent.change(productSelect, { target: { value: 'Alpha 키보드' } })
    fireEvent.change(startInput, { target: { value: '2026-01-20' } })
    fireEvent.change(endInput, { target: { value: '2026-01-21' } })
    fireEvent.change(sortKeySelect, { target: { value: 'quantity' } })
    fireEvent.change(sortDirSelect, { target: { value: 'desc' } })
    expect(resetButton.matches(':disabled')).toBe(false)
    expect(getVisibleOrderIds()).toEqual(['501'])

    fireEvent.click(resetButton)

    expect(searchInput.value).toBe('')
    expect(productSelect.value).toBe('')
    expect(startInput.value).toBe('')
    expect(endInput.value).toBe('')
    expect(sortKeySelect.value).toBe('id')
    expect(sortDirSelect.value).toBe('asc')
    expect(resetButton.matches(':disabled')).toBe(true)
    expect(getVisibleOrderIds()).toEqual(['501', '502', '503', '504'])
    expect(document.activeElement).toBe(searchInput)

    // Phase B: 날짜 입력 오류 상태에서 초기화
    fireEvent.change(startInput, { target: { value: '2026-02-30' } })
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(resetButton.matches(':disabled')).toBe(false)

    fireEvent.click(resetButton)

    expect(screen.queryByRole('alert')).toBeNull()
    expect(startInput.value).toBe('')
    expect(startInput.getAttribute('aria-invalid')).toBeNull()
    expect(getVisibleOrderIds()).toEqual(['501', '502', '503', '504'])
    expect(document.activeElement).toBe(searchInput)

    expect(controller.mocks.from.mock.calls.length).toBe(beforeFrom)
    expect(
      controller.getPendingSelectRequests('orders_practice').length,
    ).toBe(beforeSelect)
  })

  it('ORD-Q-12: 동일 세션 새로고침 후 선택 상품이 사라져도 전체로 임의 확장하지 않고 0건 안내, (현재 데이터에 없음) 옵션 및 초기화 복원을 제공함을 검증한다 [V4-ORD-02, V4-ORD-05, RV-13B-07]', async () => {
    renderOrderList()
    await fetchOrdersAndResolve(SYNTHETIC_ORDERS)

    const toolbar = getOrderToolbar()
    fireEvent.change(within(toolbar).getByLabelText('상품 필터'), {
      target: { value: '스탠드' },
    })
    expect(getVisibleOrderIds()).toEqual(['504'])

    // 새로고침 응답에서 '스탠드' 제거
    const refreshedWithoutStand = deepFreeze([
      {
        id: 591,
        quantity: 2,
        ordered_at: '2026-01-25T01:00:00Z',
        customer: { name: '신규고객1' },
        product: { product_name: 'Alpha 키보드', price: 50000 },
      },
      {
        id: 592,
        quantity: 1,
        ordered_at: '2026-01-26T01:00:00Z',
        customer: { name: '신규고객2' },
        product: { product_name: '무선 마우스', price: 20000 },
      },
    ])
    await refreshOrdersAndResolve({ data: refreshedWithoutStand, error: null })

    const refreshedToolbar = getOrderToolbar()
    const refreshedProductSelect =
      within(refreshedToolbar).getByLabelText('상품 필터')
    expect(refreshedProductSelect.value).toBe('스탠드')
    const optionTexts = Array.from(refreshedProductSelect.options).map((o) =>
      o.textContent.trim(),
    )
    expect(optionTexts).toContain('스탠드 (현재 데이터에 없음)')
    expect(within(refreshedToolbar).getByRole('status').textContent).toContain(
      '전체 2건 중 0건 표시',
    )
    expect(screen.queryByRole('table')).toBeNull()
    expect(
      screen.getByText('검색 및 필터 조건에 맞는 주문 데이터가 없습니다.'),
    ).not.toBeNull()

    // 초기화 시 새로고침된 2건 복원 및 소멸 옵션 제거
    fireEvent.click(
      within(refreshedToolbar).getByRole('button', {
        name: '검색 조건 초기화',
      }),
    )
    const afterResetProductSelect =
      within(getOrderToolbar()).getByLabelText('상품 필터')
    expect(afterResetProductSelect.value).toBe('')
    expect(
      Array.from(afterResetProductSelect.options).map((o) =>
        o.textContent.trim(),
      ),
    ).not.toContain('스탠드 (현재 데이터에 없음)')
    expect(getVisibleOrderIds()).toEqual(['591', '592'])
  })

  it('ORD-Q-13: 주문 검색·상품·날짜·정렬·초기화 전 조작 중 추가 Supabase 요청 0건 및 명시적 새로고침 시 정확히 +1건 양성 대조를 검증한다 [V4-COM-01]', async () => {
    const controller = getController()
    renderOrderList()
    await fetchOrdersAndResolve(SYNTHETIC_ORDERS)

    const beforeFrom = controller.mocks.from.mock.calls.length
    const beforeSelect =
      controller.getPendingSelectRequests('orders_practice').length
    const beforeHead = controller.getPendingHeadRequests().length

    const assertZeroDelta = () => {
      expect(controller.mocks.from.mock.calls.length).toBe(beforeFrom)
      expect(
        controller.getPendingSelectRequests('orders_practice').length,
      ).toBe(beforeSelect)
      expect(controller.getPendingHeadRequests().length).toBe(beforeHead)
    }

    const toolbar = getOrderToolbar()
    fireEvent.change(within(toolbar).getByLabelText('주문 검색'), {
      target: { value: 'Alpha' },
    })
    assertZeroDelta()

    fireEvent.change(within(toolbar).getByLabelText('상품 필터'), {
      target: { value: 'Alpha 키보드' },
    })
    assertZeroDelta()

    fireEvent.change(within(toolbar).getByLabelText('주문 시작일'), {
      target: { value: '2026-01-20' },
    })
    assertZeroDelta()

    fireEvent.change(within(toolbar).getByLabelText('주문 종료일'), {
      target: { value: '2026-01-21' },
    })
    assertZeroDelta()

    fireEvent.change(within(toolbar).getByLabelText('정렬 기준'), {
      target: { value: 'quantity' },
    })
    assertZeroDelta()

    fireEvent.change(within(toolbar).getByLabelText('정렬 방향'), {
      target: { value: 'desc' },
    })
    assertZeroDelta()

    fireEvent.click(
      within(toolbar).getByRole('button', { name: '검색 조건 초기화' }),
    )
    assertZeroDelta()

    // 양성 대조: 활성 필터 유지 상태에서 명시적 데이터 새로고침 클릭 -> 정확히 +1건
    fireEvent.change(within(toolbar).getByLabelText('주문 검색'), {
      target: { value: '검증' },
    })
    assertZeroDelta()

    await refreshOrdersAndResolve({ data: MOCK_FIXTURES.orders, error: null })
    expect(controller.mocks.from.mock.calls.length).toBe(beforeFrom + 1)
    expect(
      controller.getPendingSelectRequests('orders_practice').length,
    ).toBe(beforeSelect + 1)
    expect(controller.getPendingHeadRequests().length).toBe(beforeHead)
    expect(getVisibleOrderIds().length).toBeGreaterThan(0)
  })
})

describe('OrderList 복합 검출 및 UI·상태·접근성 계약 보강 통합 시험 (ORD-Q-S01 ~ ORD-Q-S02)', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('ORD-Q-S01: 7개 합성 주문으로 검색어·상품·시작일·종료일·정렬 복합 적용 및 4개 조건 개별 해제·복원 검출 능력과 원본 건수·집계 불변을 검증한다 [V4-ORD-01, V4-ORD-02, V4-ORD-03A, V4-ORD-04, V4-ORD-06A, V4-COM-10]', async () => {
    const comboOrders = deepFreeze([
      {
        id: 801,
        quantity: 2,
        ordered_at: '2026-01-16T01:00:00Z',
        customer: { name: '김주문' },
        product: { product_name: '키보드', price: 50000 },
      },
      {
        id: 802,
        quantity: 5,
        ordered_at: '2026-01-18T01:00:00Z',
        customer: { name: '김주문' },
        product: { product_name: '키보드', price: 50000 },
      },
      {
        id: 803,
        quantity: 4,
        ordered_at: '2026-01-17T01:00:00Z',
        customer: { name: '박다른' },
        product: { product_name: '키보드', price: 50000 },
      },
      {
        id: 804,
        quantity: 3,
        ordered_at: '2026-01-17T01:00:00Z',
        customer: { name: '김주문' },
        product: { product_name: '마우스', price: 20000 },
      },
      {
        id: 805,
        quantity: 1,
        ordered_at: '2026-01-10T01:00:00Z',
        customer: { name: '김주문' },
        product: { product_name: '키보드', price: 50000 },
      },
      {
        id: 806,
        quantity: 6,
        ordered_at: '2026-01-25T01:00:00Z',
        customer: { name: '김주문' },
        product: { product_name: '키보드', price: 50000 },
      },
      {
        id: 807,
        quantity: 10,
        ordered_at: '2026-01-05T01:00:00Z',
        customer: { name: '최기타' },
        product: { product_name: '모니터', price: 200000 },
      },
    ])

    const { container } = renderOrderList()
    await fetchOrdersAndResolve(comboOrders)

    const toolbar = getOrderToolbar()
    const metaBar = container.querySelector('.api-meta-bar')
    const summarySection = container.querySelector('.order-summary-section')
    const initialSummaryText = summarySection.textContent
    expect(metaBar.textContent).toContain('7건')
    expect(initialSummaryText).toContain('7건')
    expect(initialSummaryText).toContain('31개')

    const searchInput = within(toolbar).getByLabelText('주문 검색')
    const productSelect = within(toolbar).getByLabelText('상품 필터')
    const startInput = within(toolbar).getByLabelText('주문 시작일')
    const endInput = within(toolbar).getByLabelText('주문 종료일')
    const sortKeySelect = within(toolbar).getByLabelText('정렬 기준')
    const sortDirSelect = within(toolbar).getByLabelText('정렬 방향')

    // 1. 전체 4조건 + 수량 내림차순 적용 -> 802(5), 801(2)
    fireEvent.change(searchInput, { target: { value: '김주문' } })
    fireEvent.change(productSelect, { target: { value: '키보드' } })
    fireEvent.change(startInput, { target: { value: '2026-01-15' } })
    fireEvent.change(endInput, { target: { value: '2026-01-20' } })
    fireEvent.change(sortKeySelect, { target: { value: 'quantity' } })
    fireEvent.change(sortDirSelect, { target: { value: 'desc' } })

    const assertRestoredFull = () => {
      expect(getVisibleOrderIds()).toEqual(['802', '801'])
      expect(within(toolbar).getByRole('status').textContent).toContain(
        '전체 7건 중 2건 표시',
      )
      expect(metaBar.textContent).toContain('7건')
      expect(summarySection.textContent).toBe(initialSummaryText)
    }
    assertRestoredFull()

    // 2. 검색 조건만 해제 -> 803(박다른, 4개) 포함 -> 802, 803, 801
    fireEvent.change(searchInput, { target: { value: '' } })
    expect(getVisibleOrderIds()).toEqual(['802', '803', '801'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 7건 중 3건 표시',
    )
    expect(metaBar.textContent).toContain('7건')
    fireEvent.change(searchInput, { target: { value: '김주문' } })
    assertRestoredFull()

    // 3. 상품 필터만 해제 -> 804(마우스, 3개) 포함 -> 802, 804, 801
    fireEvent.change(productSelect, { target: { value: '' } })
    expect(getVisibleOrderIds()).toEqual(['802', '804', '801'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 7건 중 3건 표시',
    )
    expect(metaBar.textContent).toContain('7건')
    fireEvent.change(productSelect, { target: { value: '키보드' } })
    assertRestoredFull()

    // 4. 시작일만 해제 -> 805(1월10일, 1개) 포함 -> 802, 801, 805
    fireEvent.change(startInput, { target: { value: '' } })
    expect(getVisibleOrderIds()).toEqual(['802', '801', '805'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 7건 중 3건 표시',
    )
    expect(metaBar.textContent).toContain('7건')
    fireEvent.change(startInput, { target: { value: '2026-01-15' } })
    assertRestoredFull()

    // 5. 종료일만 해제 -> 806(1월25일, 6개) 포함 -> 806, 802, 801
    fireEvent.change(endInput, { target: { value: '' } })
    expect(getVisibleOrderIds()).toEqual(['806', '802', '801'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 7건 중 3건 표시',
    )
    expect(metaBar.textContent).toContain('7건')
    fireEvent.change(endInput, { target: { value: '2026-01-20' } })
    assertRestoredFull()
  })

  it('ORD-Q-S02: 실제 OrderList와 Deferred Promise로 idle/최초 loading/success/재조회 loading(7컨트롤 disabled)/Auth Busy/API error 후 재조회 복원/empty 상태 및 .api-meta-bar -> .query-toolbar -> .table-scroll DOM 배치를 검증한다 [UI-CL-02, UI-CL-04, AF-13BR-02, AF-13BR-03, A11Y-Q-01, A11Y-Q-02, NET-Q-03]', async () => {
    const controller = getController()
    const { container, rerender } = renderOrderList({ disabled: false })

    const assertAllSevenControlsDisabled = (toolbarEl, expectedDisabled) => {
      expect(
        within(toolbarEl).getByLabelText('주문 검색').matches(':disabled'),
      ).toBe(expectedDisabled)
      expect(
        within(toolbarEl).getByLabelText('상품 필터').matches(':disabled'),
      ).toBe(expectedDisabled)
      expect(
        within(toolbarEl).getByLabelText('주문 시작일').matches(':disabled'),
      ).toBe(expectedDisabled)
      expect(
        within(toolbarEl).getByLabelText('주문 종료일').matches(':disabled'),
      ).toBe(expectedDisabled)
      expect(
        within(toolbarEl).getByLabelText('정렬 기준').matches(':disabled'),
      ).toBe(expectedDisabled)
      expect(
        within(toolbarEl).getByLabelText('정렬 방향').matches(':disabled'),
      ).toBe(expectedDisabled)
      expect(
        within(toolbarEl)
          .getByRole('button', { name: '검색 조건 초기화' })
          .matches(':disabled'),
      ).toBe(expectedDisabled)
    }

    // 1. 최초 idle -> 툴바 미렌더링
    expect(
      screen.queryByRole('region', { name: '주문 검색 및 정렬 조건' }),
    ).toBeNull()

    // 2. 최초 loading (Deferred 대기) -> 툴바 미렌더링
    fireEvent.click(screen.getByRole('button', { name: '데이터 조회' }))
    const req1 = controller.getPendingSelectRequests('orders_practice')
    expect(req1).toHaveLength(1)
    expect(
      screen.queryByRole('region', { name: '주문 검색 및 정렬 조건' }),
    ).toBeNull()

    // 3. success -> 툴바 활성, DOM 순서(.api-meta-bar -> .query-toolbar -> .table-scroll) 및 외부 배치 검증
    await act(async () => {
      req1[0].deferred.resolve({ data: SYNTHETIC_ORDERS, error: null })
    })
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
    expect(toolbar.querySelector('form')).toBeNull()
    expect(
      within(toolbar)
        .getByRole('button', { name: '검색 조건 초기화' })
        .getAttribute('type'),
    ).toBe('button')

    // 활성 조건 설정 (hasActiveQuery=true 사전조건 확보)
    fireEvent.change(within(toolbar).getByLabelText('주문 검색'), {
      target: { value: 'Alpha' },
    })
    fireEvent.change(within(toolbar).getByLabelText('주문 시작일'), {
      target: { value: '2026-01-21' },
    })
    expect(getVisibleOrderIds()).toEqual(['503'])
    assertAllSevenControlsDisabled(toolbar, false)

    // 4. 재조회 loading (Deferred 대기) -> 툴바 유지 + 7컨트롤 전수 disabled
    fireEvent.click(screen.getByRole('button', { name: '데이터 새로고침' }))
    const req2 = controller.getPendingSelectRequests('orders_practice')
    expect(req2).toHaveLength(2)
    assertAllSevenControlsDisabled(getOrderToolbar(), true)

    // 재조회 완료 -> 조건·결과·건수 보존 및 7컨트롤 활성 복원
    await act(async () => {
      req2[1].deferred.resolve({ data: SYNTHETIC_ORDERS, error: null })
    })
    const toolbarAfterRefresh = getOrderToolbar()
    expect(within(toolbarAfterRefresh).getByLabelText('주문 검색').value).toBe(
      'Alpha',
    )
    expect(
      within(toolbarAfterRefresh).getByLabelText('주문 시작일').value,
    ).toBe('2026-01-21')
    expect(getVisibleOrderIds()).toEqual(['503'])
    expect(
      within(toolbarAfterRefresh).getByRole('status').textContent,
    ).toContain('전체 4건 중 1건 표시')
    assertAllSevenControlsDisabled(toolbarAfterRefresh, false)

    // 5. Auth Busy -> 툴바 유지 + 7컨트롤 전수 disabled
    rerender(
      <OrderList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={true}
      />,
    )
    assertAllSevenControlsDisabled(getOrderToolbar(), true)

    // Auth Busy 해제 -> 조건·결과·건수 보존 및 7컨트롤 활성 복원
    rerender(
      <OrderList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    const toolbarAfterBusy = getOrderToolbar()
    expect(within(toolbarAfterBusy).getByLabelText('주문 검색').value).toBe(
      'Alpha',
    )
    expect(within(toolbarAfterBusy).getByLabelText('주문 시작일').value).toBe(
      '2026-01-21',
    )
    expect(getVisibleOrderIds()).toEqual(['503'])
    expect(within(toolbarAfterBusy).getByRole('status').textContent).toContain(
      '전체 4건 중 1건 표시',
    )
    assertAllSevenControlsDisabled(toolbarAfterBusy, false)

    // 6. 동일 세션 API error -> 툴바 숨김 및 오류 배너 표시, 후속 재조회 성공 시 기존 조건 복원(AF-13BR-02)
    await refreshOrdersAndResolve({
      data: null,
      error: { message: '모의 주문 조회 오류', status: 500, code: 'PGRST500' },
    })
    expect(
      screen.queryByRole('region', { name: '주문 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain(
      '모의 주문 조회 오류',
    )

    await refreshOrdersAndResolve({ data: SYNTHETIC_ORDERS, error: null })
    const toolbarAfterRecovery = getOrderToolbar()
    expect(within(toolbarAfterRecovery).getByLabelText('주문 검색').value).toBe(
      'Alpha',
    )
    expect(
      within(toolbarAfterRecovery).getByLabelText('주문 시작일').value,
    ).toBe('2026-01-21')
    expect(getVisibleOrderIds()).toEqual(['503'])

    // 7. 원본 0건 -> 툴바 숨김 및 V3 문구 보존
    await refreshOrdersAndResolve({ data: [], error: null })
    expect(
      screen.queryByRole('region', { name: '주문 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(
      screen.getByText('조회된 주문 데이터가 없습니다. (0건)'),
    ).not.toBeNull()
  })

  it('ORD-Q-HR01A: startDate > endDate 날짜 역전 시 양쪽 날짜 입력 요소 모두에 aria-invalid="true"가 부여되고 기존 order-date-hint가 보존됨을 검증한다 [CR-13HR-01, HR01-AC-02, HR01-AC-03, HR01-AC-06, RV-13F2-01]', async () => {
    renderOrderList()
    await fetchOrdersAndResolve(SYNTHETIC_ORDERS)

    const toolbar = getOrderToolbar()
    const startInput = within(toolbar).getByLabelText('주문 시작일')
    const endInput = within(toolbar).getByLabelText('주문 종료일')

    fireEvent.change(startInput, { target: { value: '2026-01-25' } })
    fireEvent.change(endInput, { target: { value: '2026-01-20' } })

    // 사전조건: 단일 role="alert" 날짜 역전 오류 실제 발생 및 기존 힌트 유지 확인
    const alerts = screen.getAllByRole('alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0].textContent).toContain(
      '주문 시작일은 종료일보다 늦을 수 없습니다.',
    )
    expect((startInput.getAttribute('aria-describedby') ?? '').split(/\s+/)).toContain(
      'order-date-hint',
    )
    expect((endInput.getAttribute('aria-describedby') ?? '').split(/\s+/)).toContain(
      'order-date-hint',
    )

    // HR01-AC-02: 양쪽 입력 요소 모두 aria-invalid="true"
    expect(startInput.getAttribute('aria-invalid')).toBe('true')
    expect(endInput.getAttribute('aria-invalid')).toBe('true')
  })

  it('ORD-Q-HR01B: 날짜 역전 시 양쪽 입력 요소의 aria-describedby가 order-date-hint 보존과 함께 중복 없이 실제 DOM의 비공백 dateRange 오류 요소를 참조하고 단일 role=alert를 유지함을 검증한다 [CR-13HR-01, HR01-AC-02, HR01-AC-03, HR01-AC-04, HR01-AC-06, RV-13F2-01]', async () => {
    renderOrderList()
    await fetchOrdersAndResolve(SYNTHETIC_ORDERS)

    const toolbar = getOrderToolbar()
    const startInput = within(toolbar).getByLabelText('주문 시작일')
    const endInput = within(toolbar).getByLabelText('주문 종료일')

    fireEvent.change(startInput, { target: { value: '2026-01-25' } })
    fireEvent.change(endInput, { target: { value: '2026-01-20' } })

    const alerts = screen.getAllByRole('alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0].textContent).toContain(
      '주문 시작일은 종료일보다 늦을 수 없습니다.',
    )

    // HR01-AC-02, HR01-AC-03, HR01-AC-04: order-date-hint 보존 + 실제 DOM dateRange 오류 참조 + 중복 ID 0건
    for (const inputEl of [startInput, endInput]) {
      const raw = (inputEl.getAttribute('aria-describedby') ?? '').trim()
      const ids = raw ? raw.split(/\s+/) : []
      expect(ids).toContain('order-date-hint')
      expect(new Set(ids).size).toBe(ids.length)
      expect(ids.length).toBeGreaterThanOrEqual(2)

      let hasRangeErrorRef = false
      for (const id of ids) {
        const matched = document.querySelectorAll(`[id="${id}"]`)
        expect(matched).toHaveLength(1)
        const refEl = document.getElementById(id)
        expect(refEl).not.toBeNull()
        expect((refEl.textContent ?? '').trim().length).toBeGreaterThan(0)
        expect(refEl.getAttribute('role')).not.toBe('alert')
        if (
          (refEl.textContent ?? '').includes(
            '주문 시작일은 종료일보다 늦을 수 없습니다.',
          )
        ) {
          hasRangeErrorRef = true
        }
      }
      expect(hasRangeErrorRef).toBe(true)
    }

    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })

  it('ORD-Q-HR01C: 날짜 역전 오류 해소·개별 형식 오류 전환·검색 조건 초기화 후 aria-invalid/오류 참조 제거, order-date-hint 보존, 원본 집계 불변 및 추가 API 0건을 검증한다 [CR-13HR-01, HR01-AC-03, HR01-AC-05, HR01-AC-07, HR01-AC-08, HR01-AC-09]', async () => {
    const controller = getController()
    const { container } = renderOrderList()
    await fetchOrdersAndResolve(SYNTHETIC_ORDERS)

    const summaryBefore = container.querySelector(
      '.order-summary-section',
    )?.textContent
    const toolbar = getOrderToolbar()
    const startInput = within(toolbar).getByLabelText('주문 시작일')
    const endInput = within(toolbar).getByLabelText('주문 종료일')
    const fromCountBefore = controller.mocks.from.mock.calls.length

    fireEvent.change(startInput, { target: { value: '2026-01-25' } })
    fireEvent.change(endInput, { target: { value: '2026-01-20' } })

    // 무의미한 해소 통과 방지 사전조건: 교차 필드 ARIA 연결 활성화 확인
    expect(startInput.getAttribute('aria-invalid')).toBe('true')
    expect(endInput.getAttribute('aria-invalid')).toBe('true')
    expect(
      (startInput.getAttribute('aria-describedby') ?? '').trim().split(/\s+/)
        .length,
    ).toBeGreaterThanOrEqual(2)
    expect(
      (endInput.getAttribute('aria-describedby') ?? '').trim().split(/\s+/)
        .length,
    ).toBeGreaterThanOrEqual(2)

    // 1) 정상 범위로 해소 -> 교차 필드 aria-invalid 및 오류 참조 제거, order-date-hint 유지
    fireEvent.change(startInput, { target: { value: '2026-01-21' } })
    fireEvent.change(endInput, { target: { value: '2026-01-21' } })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(startInput.getAttribute('aria-invalid')).toBeNull()
    expect(endInput.getAttribute('aria-invalid')).toBeNull()
    expect(startInput.getAttribute('aria-describedby')).toBe('order-date-hint')
    expect(endInput.getAttribute('aria-describedby')).toBe('order-date-hint')
    expect(getVisibleOrderIds()).toEqual(['502', '503'])

    // 2) 개별 형식 오류 전환 -> 시작일만 개별 오류 + 힌트, 종료일은 힌트만 유지
    fireEvent.change(startInput, { target: { value: '2026/01/21' } })
    expect(startInput.getAttribute('aria-invalid')).toBe('true')
    expect(
      (startInput.getAttribute('aria-describedby') ?? '').split(/\s+/),
    ).toEqual(['order-date-hint', 'order-start-date-error'])
    expect(endInput.getAttribute('aria-invalid')).toBeNull()
    expect(endInput.getAttribute('aria-describedby')).toBe('order-date-hint')

    // 3) 재역전 후 검색 조건 초기화 -> 오류/ARIA 제거, 힌트 유지, 전체 주문·원본 집계 불변, 추가 API 0건
    fireEvent.change(startInput, { target: { value: '2026-01-25' } })
    fireEvent.change(endInput, { target: { value: '2026-01-20' } })
    expect(startInput.getAttribute('aria-invalid')).toBe('true')
    fireEvent.click(
      within(toolbar).getByRole('button', { name: '검색 조건 초기화' }),
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(startInput.getAttribute('aria-invalid')).toBeNull()
    expect(endInput.getAttribute('aria-invalid')).toBeNull()
    expect(startInput.getAttribute('aria-describedby')).toBe('order-date-hint')
    expect(endInput.getAttribute('aria-describedby')).toBe('order-date-hint')
    expect(getVisibleOrderIds()).toEqual(['501', '502', '503', '504'])
    expect(
      container.querySelector('.order-summary-section')?.textContent,
    ).toBe(summaryBefore)
    expect(controller.mocks.from.mock.calls.length).toBe(fromCountBefore)
  })

  it('ORD-Q-HR01D: [회귀 대조군] 개별 날짜 형식 오류 시 시작일만 order-date-hint와 order-start-date-error가 연결되고 단일 role=alert가 유지됨을 검증한다 [CR-13HR-01, HR01-AC-03, HR01-AC-06, HR01-AC-07, HR01-AC-09]', async () => {
    renderOrderList()
    await fetchOrdersAndResolve(SYNTHETIC_ORDERS)

    const toolbar = getOrderToolbar()
    const startInput = within(toolbar).getByLabelText('주문 시작일')
    const endInput = within(toolbar).getByLabelText('주문 종료일')

    fireEvent.change(startInput, { target: { value: '2026/01/20' } })
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(startInput.getAttribute('aria-invalid')).toBe('true')
    expect(
      (startInput.getAttribute('aria-describedby') ?? '').split(/\s+/),
    ).toEqual(['order-date-hint', 'order-start-date-error'])
    expect(document.getElementById('order-date-hint')).not.toBeNull()
    expect(document.getElementById('order-start-date-error')).not.toBeNull()
    expect(endInput.getAttribute('aria-invalid')).toBeNull()
    expect(endInput.getAttribute('aria-describedby')).toBe('order-date-hint')
  })
})
