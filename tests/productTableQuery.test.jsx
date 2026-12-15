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

import ProductList from '../src/components/ProductList'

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
 * 실제 ProductList 컴포넌트를 렌더링한다.
 *
 * @param {{
 *   sessionVersion?: number,
 *   getCurrentSessionVersion?: () => number,
 *   disabled?: boolean
 * }} [props]
 */
function renderProductList(props = {}) {
  const sessionVersion = props.sessionVersion ?? 1
  const getCurrentSessionVersion =
    props.getCurrentSessionVersion ?? (() => sessionVersion)
  const disabled = props.disabled ?? false

  return render(
    <ProductList
      sessionVersion={sessionVersion}
      getCurrentSessionVersion={getCurrentSessionVersion}
      disabled={disabled}
    />,
  )
}

/**
 * ProductList의 "데이터 조회" 버튼을 클릭하고 모의 상품 응답을 완료시킨다.
 *
 * @param {Array<object>} rows
 */
async function fetchProductsAndResolve(rows) {
  const controller = getController()
  const beforeCount =
    controller.getPendingSelectRequests('products_practice').length
  fireEvent.click(screen.getByRole('button', { name: '데이터 조회' }))

  const pending = controller.getPendingSelectRequests('products_practice')
  expect(pending).toHaveLength(beforeCount + 1)

  await act(async () => {
    pending[pending.length - 1].deferred.resolve({
      data: rows,
      error: null,
    })
  })
}

/**
 * ProductList의 "데이터 새로고침" 버튼을 클릭하고 모의 상품 응답을 완료시킨다.
 *
 * @param {{ data?: Array<object> | null, error?: object | null }} payload
 */
async function refreshProductsAndResolve(payload) {
  const controller = getController()
  const beforeCount =
    controller.getPendingSelectRequests('products_practice').length
  fireEvent.click(screen.getByRole('button', { name: '데이터 새로고침' }))

  const pending = controller.getPendingSelectRequests('products_practice')
  expect(pending).toHaveLength(beforeCount + 1)

  await act(async () => {
    pending[pending.length - 1].deferred.resolve(payload)
  })
}

/**
 * 현재 상품 테이블 tbody의 각 행 첫 번째 셀(상품 ID) 텍스트 배열을 반환한다.
 *
 * @returns {string[]}
 */
function getVisibleProductIds() {
  const table = screen.getByRole('table')
  const rows = within(table).getAllByRole('row').slice(1)
  return rows.map((row) =>
    within(row).getAllByRole('cell')[0].textContent.trim(),
  )
}

/**
 * 상품 검색·필터·정렬 툴바 region 요소를 조회한다.
 *
 * @returns {HTMLElement}
 */
function getProductToolbar() {
  return screen.getByRole('region', { name: '상품 검색 및 정렬 조건' })
}

/**
 * 상품 페이지 기본 합성 픽스처 (실제 운영 데이터 미사용).
 */
const SYNTHETIC_PRODUCTS = deepFreeze([
  {
    id: 201,
    product_name: 'Alpha 키보드',
    price: 55000,
    stock: 12,
    created_at: '2026-01-12T01:00:00Z',
  },
  {
    id: 202,
    product_name: 'Beta 마우스',
    price: 12000.5,
    stock: 4,
    created_at: '2026-01-10T01:00:00Z',
  },
  {
    id: 203,
    product_name: '가방 프로',
    price: 0,
    stock: 0,
    created_at: '2026-01-11T01:00:00Z',
  },
  {
    id: 204,
    product_name: '하늘 스탠드',
    price: 210000,
    stock: 1,
    created_at: '2026-01-13T01:00:00Z',
  },
])

describe('ProductList 검색·필터·정렬 승인 통합 시험 (PRD-Q-01 ~ PRD-Q-12)', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('PRD-Q-01: 상품명 부분 검색에서 앞뒤 공백 제거·대소문자 무시·한글 NFC/NFD 정규화 및 product_name null 행 무예외 처리를 검증한다 [V4-PRD-01, V4-COM-03, V4-COM-04, V4-COM-05, V4-COM-06]', async () => {
    const controller = getController()
    const nfdBagName = '\u1100\u1161\u1107\u1161\u11BC 프로'
    const nfcBagName = '가방 프로'
    // 실제 NFD 자모 분해 문자열과 NFC 완성형 문자열의 코드 단위 차이를 선행 보장한다.
    expect(nfdBagName).not.toBe(nfcBagName)
    expect(nfdBagName.normalize('NFC')).toBe(nfcBagName)

    const searchFixtures = deepFreeze([
      {
        id: 301,
        product_name: 'Alpha 키보드',
        price: 55000,
        stock: 10,
        created_at: '2026-01-10T01:00:00Z',
      },
      {
        id: 302,
        product_name: nfdBagName,
        price: 32000,
        stock: 5,
        created_at: '2026-01-11T01:00:00Z',
      },
      {
        id: 303,
        product_name: 'BETA 마우스',
        price: 18000,
        stock: 2,
        created_at: '2026-01-12T01:00:00Z',
      },
      {
        id: 304,
        product_name: null,
        price: 9000,
        stock: 3,
        created_at: '2026-01-13T01:00:00Z',
      },
    ])

    renderProductList()
    await fetchProductsAndResolve(searchFixtures)

    const beforeFromCalls = controller.mocks.from.mock.calls.length
    const beforeSelectCalls =
      controller.getPendingSelectRequests('products_practice').length

    const toolbar = getProductToolbar()
    const searchInput = within(toolbar).getByLabelText('상품명 검색')
    expect(searchInput.id).toBe('product-search-input')
    expect(searchInput.getAttribute('type')).toBe('search')
    expect(searchInput.getAttribute('placeholder')).toBe('상품명 검색')

    // 영문 앞뒤 공백 + 대소문자 혼용 검색
    fireEvent.change(searchInput, { target: { value: '  aLpHa  ' } })
    expect(getVisibleProductIds()).toEqual(['301'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 4건 중 1건 표시',
    )

    // 한글 NFC 검색어로 NFD 자모 분해 상품명 매칭 (null 행 예외 0건)
    fireEvent.change(searchInput, { target: { value: '가방' } })
    expect(getVisibleProductIds()).toEqual(['302'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 4건 중 1건 표시',
    )

    // 공백 전용 검색어는 필터 미적용으로 전체 복원 (null 행 포함)
    fireEvent.change(searchInput, { target: { value: '   ' } })
    expect(getVisibleProductIds()).toEqual(['301', '302', '303', '304'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 4건 중 4건 표시',
    )

    expect(controller.mocks.from.mock.calls.length).toBe(beforeFromCalls)
    expect(
      controller.getPendingSelectRequests('products_practice').length,
    ).toBe(beforeSelectCalls)
  })

  it('PRD-Q-02: 최소/최대 가격 단독·조합 범위 필터에서 0원·소수 가격·경계값 포함 및 null·음수 가격 제외를 검증한다 [V4-PRD-02, RV-13B-03, RV-13B-04]', async () => {
    const priceFixtures = deepFreeze([
      {
        id: 401,
        product_name: '무료 샘플',
        price: 0,
        stock: 10,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 402,
        product_name: '소수 가격 상품',
        price: 12000.5,
        stock: 8,
        created_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 403,
        product_name: '문자열 가격 키보드',
        price: '55000',
        stock: 6,
        created_at: '2026-01-03T00:00:00Z',
      },
      {
        id: 404,
        product_name: '고가 모니터',
        price: 210000,
        stock: 3,
        created_at: '2026-01-04T00:00:00Z',
      },
      {
        id: 405,
        product_name: '가격 누락 상품',
        price: null,
        stock: 5,
        created_at: '2026-01-05T00:00:00Z',
      },
      {
        id: 406,
        product_name: '음수 가격 비정상 상품',
        price: -500,
        stock: 2,
        created_at: '2026-01-06T00:00:00Z',
      },
    ])

    renderProductList()
    await fetchProductsAndResolve(priceFixtures)

    const toolbar = getProductToolbar()
    const minPriceInput = within(toolbar).getByLabelText('최소 가격(원)')
    const maxPriceInput = within(toolbar).getByLabelText('최대 가격(원)')

    expect(minPriceInput.id).toBe('product-min-price')
    expect(maxPriceInput.id).toBe('product-max-price')
    expect(minPriceInput.getAttribute('type')).toBe('text')
    expect(maxPriceInput.getAttribute('type')).toBe('text')
    expect(minPriceInput.getAttribute('inputmode')).toBe('decimal')
    expect(maxPriceInput.getAttribute('inputmode')).toBe('decimal')

    // minPrice 단독 (소수 경계값 12000.5 포함, 0/null/음수 제외)
    fireEvent.change(minPriceInput, { target: { value: '12000.5' } })
    expect(getVisibleProductIds()).toEqual(['402', '403', '404'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 6건 중 3건 표시',
    )

    // maxPrice 단독 (0원 및 소수 가격 포함, 210000/null/음수 제외)
    fireEvent.change(minPriceInput, { target: { value: '' } })
    fireEvent.change(maxPriceInput, { target: { value: '55000' } })
    expect(getVisibleProductIds()).toEqual(['401', '402', '403'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 6건 중 3건 표시',
    )

    // minPrice + maxPrice 조합 (0 ~ 12000.5 포함 경계)
    fireEvent.change(minPriceInput, { target: { value: '0' } })
    fireEvent.change(maxPriceInput, { target: { value: '12000.5' } })
    expect(getVisibleProductIds()).toEqual(['401', '402'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 6건 중 2건 표시',
    )

    // 빈 입력 복원 시 null·음수 가격 행 포함 전체 복귀
    fireEvent.change(minPriceInput, { target: { value: '' } })
    fireEvent.change(maxPriceInput, { target: { value: '' } })
    expect(getVisibleProductIds()).toEqual([
      '401',
      '402',
      '403',
      '404',
      '405',
      '406',
    ])
  })

  it('PRD-Q-03: minPrice=0 및 maxPrice=0 입력 시 실제 0원 상품만 포함하고 null·빈 문자열·undefined 가격은 제외한다 [V4-PRD-02, V4-COM-06]', async () => {
    const zeroPriceFixtures = deepFreeze([
      {
        id: 411,
        product_name: '숫자 0원 상품',
        price: 0,
        stock: 5,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 412,
        product_name: '문자열 0원 상품',
        price: '0',
        stock: 3,
        created_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 413,
        product_name: '1000원 상품',
        price: 1000,
        stock: 7,
        created_at: '2026-01-03T00:00:00Z',
      },
      {
        id: 414,
        product_name: 'null 가격 상품',
        price: null,
        stock: 4,
        created_at: '2026-01-04T00:00:00Z',
      },
      {
        id: 415,
        product_name: '빈 문자열 가격 상품',
        price: '',
        stock: 2,
        created_at: '2026-01-05T00:00:00Z',
      },
      {
        id: 416,
        product_name: 'undefined 가격 상품',
        price: undefined,
        stock: 1,
        created_at: '2026-01-06T00:00:00Z',
      },
    ])

    renderProductList()
    await fetchProductsAndResolve(zeroPriceFixtures)

    const toolbar = getProductToolbar()
    fireEvent.change(within(toolbar).getByLabelText('최소 가격(원)'), {
      target: { value: '0' },
    })
    fireEvent.change(within(toolbar).getByLabelText('최대 가격(원)'), {
      target: { value: '0' },
    })

    expect(getVisibleProductIds()).toEqual(['411', '412'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 6건 중 2건 표시',
    )
  })

  it('PRD-Q-04: 비숫자·음수·지수 표기 및 동시 가격 입력 오류 시 단일 role=alert, aria-invalid/aria-describedby 연결, 전용 건수 문구 및 테이블 숨김을 검증한다 [V4-PRD-02, UI-CL-03, A11Y-Q-01]', async () => {
    renderProductList()
    await fetchProductsAndResolve(SYNTHETIC_PRODUCTS)

    const toolbar = getProductToolbar()
    const minPriceInput = within(toolbar).getByLabelText('최소 가격(원)')
    const maxPriceInput = within(toolbar).getByLabelText('최대 가격(원)')

    // 1. 비숫자 입력 ('abc')
    fireEvent.change(minPriceInput, { target: { value: 'abc' } })
    expect(minPriceInput.value).toBe('abc')
    expect(minPriceInput.getAttribute('aria-invalid')).toBe('true')
    const minDescribedBy = (
      minPriceInput.getAttribute('aria-describedby') ?? ''
    ).split(/\s+/)
    expect(minDescribedBy).toContain('product-min-price-error')

    const minFieldError = document.getElementById('product-min-price-error')
    expect(minFieldError).not.toBeNull()
    expect(minFieldError.textContent.trim().length).toBeGreaterThan(0)

    const alertsAfterAlpha = screen.getAllByRole('alert')
    expect(alertsAfterAlpha).toHaveLength(1)
    expect(alertsAfterAlpha[0].getAttribute('aria-live')).toBe('assertive')
    const alertItemsAlpha = within(alertsAfterAlpha[0]).getAllByRole('listitem')
    expect(alertItemsAlpha).toHaveLength(1)
    expect(alertItemsAlpha[0].textContent.trim()).toBe(
      minFieldError.textContent.trim(),
    )

    const status = within(toolbar).getByRole('status')
    expect(status.textContent).toContain(
      '전체 4건 (필터 입력 오류 확인 필요)',
    )
    expect(status.textContent).not.toContain('전체 4건 중 0건 표시')
    expect(screen.queryByRole('table')).toBeNull()
    expect(
      screen.getByText('입력한 필터 조건을 확인해 주세요.'),
    ).not.toBeNull()
    expect(
      screen.queryByText('검색 및 필터 조건에 맞는 상품 데이터가 없습니다.'),
    ).toBeNull()

    // 2. 음수 입력 ('-100')
    fireEvent.change(minPriceInput, { target: { value: '-100' } })
    expect(minPriceInput.value).toBe('-100')
    expect(minPriceInput.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.queryByRole('table')).toBeNull()

    // 3. 지수 표기 입력 ('1e5') -> 엄격 숫자 파서 거부
    fireEvent.change(minPriceInput, { target: { value: '1e5' } })
    expect(minPriceInput.value).toBe('1e5')
    expect(minPriceInput.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.queryByRole('table')).toBeNull()

    // 4. 최소·최대 동시 오류 -> 단일 role=alert 내 2건 ul/li 순서 보존, 개별 필드 alert 중복 없음
    fireEvent.change(minPriceInput, { target: { value: 'abc' } })
    fireEvent.change(maxPriceInput, { target: { value: '-50' } })
    expect(minPriceInput.getAttribute('aria-invalid')).toBe('true')
    expect(maxPriceInput.getAttribute('aria-invalid')).toBe('true')
    const maxDescribedBy = (
      maxPriceInput.getAttribute('aria-describedby') ?? ''
    ).split(/\s+/)
    expect(maxDescribedBy).toContain('product-max-price-error')

    const minErrEl = document.getElementById('product-min-price-error')
    const maxErrEl = document.getElementById('product-max-price-error')
    expect(minErrEl).not.toBeNull()
    expect(maxErrEl).not.toBeNull()

    const alertsBoth = screen.getAllByRole('alert')
    expect(alertsBoth).toHaveLength(1)
    const itemsBoth = within(alertsBoth[0]).getAllByRole('listitem')
    expect(itemsBoth).toHaveLength(2)
    expect(itemsBoth[0].textContent.trim()).toBe(minErrEl.textContent.trim())
    expect(itemsBoth[1].textContent.trim()).toBe(maxErrEl.textContent.trim())

    // 5. 입력 제거 시 오류 즉시 해소 및 테이블 복원
    fireEvent.change(minPriceInput, { target: { value: '' } })
    fireEvent.change(maxPriceInput, { target: { value: '' } })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(minPriceInput.getAttribute('aria-invalid')).toBeNull()
    expect(maxPriceInput.getAttribute('aria-invalid')).toBeNull()
    expect(status.textContent).toContain('전체 4건 중 4건 표시')
    expect(getVisibleProductIds()).toEqual(['201', '202', '203', '204'])
  })

  it('PRD-Q-05: minPrice > maxPrice 역전 입력 시 승인 범위 오류 문구, 단일 role=alert 및 테이블 숨김과 수정 후 복원을 검증한다 [V4-PRD-02, UI-CL-03]', async () => {
    renderProductList()
    await fetchProductsAndResolve(SYNTHETIC_PRODUCTS)

    const toolbar = getProductToolbar()
    const minPriceInput = within(toolbar).getByLabelText('최소 가격(원)')
    const maxPriceInput = within(toolbar).getByLabelText('최대 가격(원)')

    fireEvent.change(minPriceInput, { target: { value: '100000' } })
    fireEvent.change(maxPriceInput, { target: { value: '50000' } })

    expect(minPriceInput.value).toBe('100000')
    expect(maxPriceInput.value).toBe('50000')

    const alerts = screen.getAllByRole('alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0].getAttribute('aria-live')).toBe('assertive')
    expect(alerts[0].textContent).toContain(
      '최소 가격은 최대 가격보다 클 수 없습니다.',
    )

    const status = within(toolbar).getByRole('status')
    expect(status.textContent).toContain(
      '전체 4건 (필터 입력 오류 확인 필요)',
    )
    expect(screen.queryByRole('table')).toBeNull()
    expect(
      screen.getByText('입력한 필터 조건을 확인해 주세요.'),
    ).not.toBeNull()
    expect(
      screen.queryByText('검색 및 필터 조건에 맞는 상품 데이터가 없습니다.'),
    ).toBeNull()

    // 최대 가격을 정상 범위(250000)로 수정 시 오류 즉시 해제 및 정상 필터 결과 표시
    fireEvent.change(maxPriceInput, { target: { value: '250000' } })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(getVisibleProductIds()).toEqual(['204'])
    expect(status.textContent).toContain('전체 4건 중 1건 표시')
  })

  it('PRD-Q-06A: 재고 0/1/5/6/null 경계값에서 5개 재고 상태 옵션(재고 있음·부족 의도적 중첩 및 품절·미확인 배타 분리)을 검증한다 [V4-PRD-03, RV-13B-03]', async () => {
    const stockBoundaryFixtures = deepFreeze([
      {
        id: 501,
        product_name: '품절 상품',
        price: 10000,
        stock: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 502,
        product_name: '재고 1개 상품',
        price: 15000,
        stock: 1,
        created_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 503,
        product_name: '재고 5개 상품',
        price: 20000,
        stock: 5,
        created_at: '2026-01-03T00:00:00Z',
      },
      {
        id: 504,
        product_name: '재고 6개 상품',
        price: 25000,
        stock: 6,
        created_at: '2026-01-04T00:00:00Z',
      },
      {
        id: 505,
        product_name: '재고 미확인 상품',
        price: 30000,
        stock: null,
        created_at: '2026-01-05T00:00:00Z',
      },
    ])

    renderProductList()
    await fetchProductsAndResolve(stockBoundaryFixtures)

    const toolbar = getProductToolbar()
    const stockSelect = within(toolbar).getByLabelText('재고 상태')
    expect(stockSelect.id).toBe('product-stock-filter')

    const optionValues = Array.from(stockSelect.options).map((o) => o.value)
    expect(optionValues).toEqual([
      'all',
      'in_stock',
      'low_stock',
      'out_of_stock',
      'unknown',
    ])

    // all -> 전체 5건
    expect(getVisibleProductIds()).toEqual(['501', '502', '503', '504', '505'])

    // in_stock (1개 이상) -> 1, 5, 6 (low_stock과 의도적 중첩)
    fireEvent.change(stockSelect, { target: { value: 'in_stock' } })
    expect(getVisibleProductIds()).toEqual(['502', '503', '504'])

    // low_stock (1~5개) -> 1, 5 (0, 6, null 제외)
    fireEvent.change(stockSelect, { target: { value: 'low_stock' } })
    expect(getVisibleProductIds()).toEqual(['502', '503'])

    // out_of_stock (0개) -> 0만 배타 포함
    fireEvent.change(stockSelect, { target: { value: 'out_of_stock' } })
    expect(getVisibleProductIds()).toEqual(['501'])

    // unknown (미확인) -> null만 배타 포함 (0 제외)
    fireEvent.change(stockSelect, { target: { value: 'unknown' } })
    expect(getVisibleProductIds()).toEqual(['505'])

    // all 복귀
    fireEvent.change(stockSelect, { target: { value: 'all' } })
    expect(getVisibleProductIds()).toEqual(['501', '502', '503', '504', '505'])
  })

  it('PRD-Q-06B: 음수(-2)·비정수 소수(2.5)·안전 정수 초과 재고가 분류 공백 없이 unknown에만 분류되고 재고 정렬 asc/desc 모두 최하단에 배치됨을 검증한다 [V4-PRD-03, V4-PRD-04, RV-13B-03]', async () => {
    const unsafeIntStock = Number.MAX_SAFE_INTEGER + 10
    expect(Number.isSafeInteger(unsafeIntStock)).toBe(false)

    const invalidStockFixtures = deepFreeze([
      {
        id: 511,
        product_name: '정상 품절',
        price: 10000,
        stock: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 512,
        product_name: '정상 부족',
        price: 12000,
        stock: 3,
        created_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 513,
        product_name: '정상 충분',
        price: 14000,
        stock: 10,
        created_at: '2026-01-03T00:00:00Z',
      },
      {
        id: 514,
        product_name: '누락 재고',
        price: 16000,
        stock: null,
        created_at: '2026-01-04T00:00:00Z',
      },
      {
        id: 515,
        product_name: '음수 재고',
        price: 18000,
        stock: -2,
        created_at: '2026-01-05T00:00:00Z',
      },
      {
        id: 516,
        product_name: '소수 재고',
        price: 20000,
        stock: 2.5,
        created_at: '2026-01-06T00:00:00Z',
      },
      {
        id: 517,
        product_name: '안전정수 초과 숫자 재고',
        price: 22000,
        stock: unsafeIntStock,
        created_at: '2026-01-07T00:00:00Z',
      },
      {
        id: 518,
        product_name: '안전정수 초과 문자열 재고',
        price: 24000,
        stock: '9007199254740993',
        created_at: '2026-01-08T00:00:00Z',
      },
    ])

    renderProductList()
    await fetchProductsAndResolve(invalidStockFixtures)

    const toolbar = getProductToolbar()
    const stockSelect = within(toolbar).getByLabelText('재고 상태')

    // 비정상 재고는 정상 그룹 어디에도 오분류되지 않음
    fireEvent.change(stockSelect, { target: { value: 'in_stock' } })
    expect(getVisibleProductIds()).toEqual(['512', '513'])

    fireEvent.change(stockSelect, { target: { value: 'low_stock' } })
    expect(getVisibleProductIds()).toEqual(['512'])

    fireEvent.change(stockSelect, { target: { value: 'out_of_stock' } })
    expect(getVisibleProductIds()).toEqual(['511'])

    // 분류 공백 없이 unknown에 5건(null, -2, 2.5, unsafe number, unsafe string) 모두 포함
    fireEvent.change(stockSelect, { target: { value: 'unknown' } })
    expect(getVisibleProductIds()).toEqual(['514', '515', '516', '517', '518'])

    // 전체 복귀 후 재고 정렬 asc/desc 양방향 모두 비정상·null 5건이 최하단(ID asc 동률 tie-break)에 고정 배치
    fireEvent.change(stockSelect, { target: { value: 'all' } })
    const sortKeySelect = within(toolbar).getByLabelText('정렬 기준')
    const sortDirSelect = within(toolbar).getByLabelText('정렬 방향')

    fireEvent.change(sortKeySelect, { target: { value: 'stock' } })
    fireEvent.change(sortDirSelect, { target: { value: 'asc' } })
    expect(getVisibleProductIds()).toEqual([
      '511',
      '512',
      '513',
      '514',
      '515',
      '516',
      '517',
      '518',
    ])

    fireEvent.change(sortDirSelect, { target: { value: 'desc' } })
    expect(getVisibleProductIds()).toEqual([
      '513',
      '512',
      '511',
      '514',
      '515',
      '516',
      '517',
      '518',
    ])
  })

  it('PRD-Q-07: 상품명·가격(문자열 숫자·소수 포함)·재고 정렬, 무효·null 최하단, 동률 ID 오름차순 및 원본 깊은 불변성을 검증한다 [V4-PRD-04, V4-COM-02, V4-COM-07, V4-COM-08, DCR-13C2-01, RV-13B-03]', async () => {
    const sortFixtures = deepFreeze([
      {
        id: 605,
        product_name: '하늘 스탠드',
        price: '55000',
        stock: 10,
        created_at: '2026-01-05T00:00:00Z',
      },
      {
        id: 602,
        product_name: '가방',
        price: '9000',
        stock: 2,
        created_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 604,
        product_name: 'Alpha 키보드',
        price: 12000.5,
        stock: 2,
        created_at: '2026-01-04T00:00:00Z',
      },
      {
        id: 601,
        product_name: 'Beta 마우스',
        price: 12000.5,
        stock: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 603,
        product_name: null,
        price: null,
        stock: null,
        created_at: '2026-01-03T00:00:00Z',
      },
      {
        id: 606,
        product_name: '다용도 허브',
        price: -100,
        stock: -1,
        created_at: '2026-01-06T00:00:00Z',
      },
    ])
    const beforeSnapshot = cloneSnapshot(sortFixtures)

    renderProductList()
    await fetchProductsAndResolve(sortFixtures)

    const toolbar = getProductToolbar()
    const sortKeySelect = within(toolbar).getByLabelText('정렬 기준')
    const sortDirSelect = within(toolbar).getByLabelText('정렬 방향')

    expect(sortKeySelect.id).toBe('product-sort-key')
    expect(sortDirSelect.id).toBe('product-sort-dir')
    expect(Array.from(sortKeySelect.options).map((o) => o.value)).toEqual([
      'id',
      'product_name',
      'price',
      'stock',
    ])

    // 기본 정렬: id asc
    expect(getVisibleProductIds()).toEqual([
      '601',
      '602',
      '603',
      '604',
      '605',
      '606',
    ])

    // 상품명 asc (DCR-13C2-01 'en' Collator: 영문 Alpha -> Beta -> 한글 가방 -> 다용도 허브 -> 하늘 스탠드, null 최하단)
    fireEvent.change(sortKeySelect, { target: { value: 'product_name' } })
    fireEvent.change(sortDirSelect, { target: { value: 'asc' } })
    expect(getVisibleProductIds()).toEqual([
      '604',
      '601',
      '602',
      '606',
      '605',
      '603',
    ])

    // 상품명 desc (역순 + null 최하단 유지)
    fireEvent.change(sortDirSelect, { target: { value: 'desc' } })
    expect(getVisibleProductIds()).toEqual([
      '605',
      '606',
      '602',
      '601',
      '604',
      '603',
    ])

    // 가격 asc: 숫자 비교 "9000"(602) < 12000.5(601,604 ID asc) < "55000"(605), null(603)/음수(606) 최하단(ID asc)
    fireEvent.change(sortKeySelect, { target: { value: 'price' } })
    fireEvent.change(sortDirSelect, { target: { value: 'asc' } })
    expect(getVisibleProductIds()).toEqual([
      '602',
      '601',
      '604',
      '605',
      '603',
      '606',
    ])

    // 가격 desc: 55000(605) > 12000.5(동률 시 보조 ID asc: 601 -> 604) > 9000(602), 무효(603, 606) 최하단
    fireEvent.change(sortDirSelect, { target: { value: 'desc' } })
    expect(getVisibleProductIds()).toEqual([
      '605',
      '601',
      '604',
      '602',
      '603',
      '606',
    ])

    // 재고 asc: 0(601) < 2(동률 ID asc: 602 -> 604) < 10(605), 무효(603, 606) 최하단
    fireEvent.change(sortKeySelect, { target: { value: 'stock' } })
    fireEvent.change(sortDirSelect, { target: { value: 'asc' } })
    expect(getVisibleProductIds()).toEqual([
      '601',
      '602',
      '604',
      '605',
      '603',
      '606',
    ])

    // 재고 desc: 10(605) > 2(동률 ID asc: 602 -> 604) > 0(601), 무효(603, 606) 최하단
    fireEvent.change(sortDirSelect, { target: { value: 'desc' } })
    expect(getVisibleProductIds()).toEqual([
      '605',
      '602',
      '604',
      '601',
      '603',
      '606',
    ])

    // 원본 깊은 불변성 보장
    expect(sortFixtures).toEqual(beforeSnapshot)
  })

  it('PRD-Q-08: 검색어+가격 범위+재고 상태+정렬 복합 조건 적용 및 부분 해제 시 건수 문구 갱신과 기존 .api-meta-bar 원본 건수 보존을 검증한다 [V4-PRD-05, V4-COM-10, AF-13BR-03]', async () => {
    const comboFixtures = deepFreeze([
      {
        id: 701,
        product_name: '무선 키보드 기본형',
        price: 35000,
        stock: 3,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 702,
        product_name: '무선 키보드 프로',
        price: 89000,
        stock: 2,
        created_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 703,
        product_name: '무선 키보드 미니',
        price: 45000,
        stock: 15,
        created_at: '2026-01-03T00:00:00Z',
      },
      {
        id: 704,
        product_name: '유선 마우스',
        price: 25000,
        stock: 4,
        created_at: '2026-01-04T00:00:00Z',
      },
      {
        id: 705,
        product_name: '무선 마우스',
        price: 60000,
        stock: 3,
        created_at: '2026-01-05T00:00:00Z',
      },
      {
        id: 706,
        product_name: '키보드 보급형',
        price: 20000,
        stock: 3,
        created_at: '2026-01-06T00:00:00Z',
      },
      {
        id: 707,
        product_name: '키보드 고급형',
        price: 100000,
        stock: 3,
        created_at: '2026-01-07T00:00:00Z',
      },
    ])

    const { container } = renderProductList()
    await fetchProductsAndResolve(comboFixtures)

    const toolbar = getProductToolbar()
    const metaBar = container.querySelector('.api-meta-bar')
    expect(metaBar.textContent).toContain('조회 건수:')
    expect(metaBar.textContent).toContain('7건')

    const searchInput = within(toolbar).getByLabelText('상품명 검색')
    const minPriceInput = within(toolbar).getByLabelText('최소 가격(원)')
    const maxPriceInput = within(toolbar).getByLabelText('최대 가격(원)')
    const stockSelect = within(toolbar).getByLabelText('재고 상태')
    const sortKeySelect = within(toolbar).getByLabelText('정렬 기준')
    const sortDirSelect = within(toolbar).getByLabelText('정렬 방향')

    // 1. 전체 조건 적용: 검색어 '키보드' + 가격 30000~90000 + 재고 부족(1~5개) + 가격 내림차순
    fireEvent.change(searchInput, { target: { value: '키보드' } })
    fireEvent.change(minPriceInput, { target: { value: '30000' } })
    fireEvent.change(maxPriceInput, { target: { value: '90000' } })
    fireEvent.change(stockSelect, { target: { value: 'low_stock' } })
    fireEvent.change(sortKeySelect, { target: { value: 'price' } })
    fireEvent.change(sortDirSelect, { target: { value: 'desc' } })

    expect(getVisibleProductIds()).toEqual(['702', '701'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 7건 중 2건 표시',
    )
    expect(metaBar.textContent).toContain('7건')

    // 2. 검색 조건만 해제 -> 705(무선 마우스, 60000, stock 3) 포함 후 복원
    fireEvent.change(searchInput, { target: { value: '' } })
    expect(getVisibleProductIds()).toEqual(['702', '705', '701'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 7건 중 3건 표시',
    )
    expect(metaBar.textContent).toContain('7건')

    fireEvent.change(searchInput, { target: { value: '키보드' } })
    expect(getVisibleProductIds()).toEqual(['702', '701'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 7건 중 2건 표시',
    )
    expect(metaBar.textContent).toContain('7건')

    // 3. 최소 가격 조건만 해제 -> 706(키보드 보급형, 20000, stock 3) 포함 후 복원
    fireEvent.change(minPriceInput, { target: { value: '' } })
    expect(getVisibleProductIds()).toEqual(['702', '701', '706'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 7건 중 3건 표시',
    )
    expect(metaBar.textContent).toContain('7건')

    fireEvent.change(minPriceInput, { target: { value: '30000' } })
    expect(getVisibleProductIds()).toEqual(['702', '701'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 7건 중 2건 표시',
    )
    expect(metaBar.textContent).toContain('7건')

    // 4. 최대 가격 조건만 해제 -> 707(키보드 고급형, 100000, stock 3) 포함 후 복원
    fireEvent.change(maxPriceInput, { target: { value: '' } })
    expect(getVisibleProductIds()).toEqual(['707', '702', '701'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 7건 중 3건 표시',
    )
    expect(metaBar.textContent).toContain('7건')

    fireEvent.change(maxPriceInput, { target: { value: '90000' } })
    expect(getVisibleProductIds()).toEqual(['702', '701'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 7건 중 2건 표시',
    )
    expect(metaBar.textContent).toContain('7건')

    // 5. 재고 조건만 해제 -> 703(무선 키보드 미니, 45000, stock 15) 포함 후 복원
    fireEvent.change(stockSelect, { target: { value: 'all' } })
    expect(getVisibleProductIds()).toEqual(['702', '703', '701'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 7건 중 3건 표시',
    )
    expect(metaBar.textContent).toContain('7건')

    fireEvent.change(stockSelect, { target: { value: 'low_stock' } })
    expect(getVisibleProductIds()).toEqual(['702', '701'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 7건 중 2건 표시',
    )
    expect(metaBar.textContent).toContain('7건')
  })

  it('PRD-Q-09: 원본 데이터 0건(툴바 미노출·V3 문구 보존)과 필터 결과 0건(전용 안내·초기화 버튼) UI의 엄격한 분리를 검증한다 [V4-PRD-05, V4-COM-09]', async () => {
    renderProductList()

    // 1. 원본 데이터 0건 응답
    await fetchProductsAndResolve([])
    expect(
      screen.queryByRole('region', { name: '상품 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(
      screen.getByText('조회된 상품 데이터가 없습니다. (0건)'),
    ).not.toBeNull()
    expect(
      screen.queryByText('검색 및 필터 조건에 맞는 상품 데이터가 없습니다.'),
    ).toBeNull()

    // 2. 정상 데이터 수신 후 조건 불일치로 필터 결과 0건 유도
    await refreshProductsAndResolve({ data: SYNTHETIC_PRODUCTS, error: null })
    const toolbar = getProductToolbar()
    fireEvent.change(within(toolbar).getByLabelText('상품명 검색'), {
      target: { value: '존재하지않는상품명' },
    })

    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 4건 중 0건 표시',
    )
    expect(screen.queryByRole('table')).toBeNull()
    expect(
      screen.queryByText('조회된 상품 데이터가 없습니다. (0건)'),
    ).toBeNull()

    const emptyNotice = screen.getByText(
      '검색 및 필터 조건에 맞는 상품 데이터가 없습니다.',
    )
    expect(emptyNotice).not.toBeNull()

    // 전용 안내 영역의 초기화 버튼 클릭으로 전체 상품 테이블 복원
    const emptyBox = emptyNotice.closest('.empty-result-box--filtered')
    expect(emptyBox).not.toBeNull()
    fireEvent.click(
      within(emptyBox).getByRole('button', { name: '검색 조건 초기화' }),
    )
    expect(getVisibleProductIds()).toEqual(['201', '202', '203', '204'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 4건 중 4건 표시',
    )
  })

  it('PRD-Q-10: 복합 필터 활성 상태와 입력 오류 상태에서 검색 조건 초기화 클릭 시 전 조건·오류·전체 행 복원, 포커스 복귀 및 추가 요청 0건을 검증한다 [V4-PRD-06, UI-CL-04, V4-COM-01]', async () => {
    const controller = getController()
    renderProductList()
    await fetchProductsAndResolve(SYNTHETIC_PRODUCTS)

    const beforeFromCalls = controller.mocks.from.mock.calls.length
    const beforeSelectCalls =
      controller.getPendingSelectRequests('products_practice').length

    const toolbar = getProductToolbar()
    const searchInput = within(toolbar).getByLabelText('상품명 검색')
    const minPriceInput = within(toolbar).getByLabelText('최소 가격(원)')
    const maxPriceInput = within(toolbar).getByLabelText('최대 가격(원)')
    const stockSelect = within(toolbar).getByLabelText('재고 상태')
    const sortKeySelect = within(toolbar).getByLabelText('정렬 기준')
    const sortDirSelect = within(toolbar).getByLabelText('정렬 방향')
    const resetButton = within(toolbar).getByRole('button', {
      name: '검색 조건 초기화',
    })

    // 초기 상태: 초기화 버튼 비활성
    expect(resetButton.matches(':disabled')).toBe(true)

    // Phase A: 복합 조건 활성 후 초기화
    fireEvent.change(searchInput, { target: { value: 'Alpha' } })
    fireEvent.change(minPriceInput, { target: { value: '10000' } })
    fireEvent.change(maxPriceInput, { target: { value: '100000' } })
    fireEvent.change(stockSelect, { target: { value: 'in_stock' } })
    fireEvent.change(sortKeySelect, { target: { value: 'price' } })
    fireEvent.change(sortDirSelect, { target: { value: 'desc' } })
    expect(resetButton.matches(':disabled')).toBe(false)
    expect(getVisibleProductIds()).toEqual(['201'])

    fireEvent.click(resetButton)

    expect(searchInput.value).toBe('')
    expect(minPriceInput.value).toBe('')
    expect(maxPriceInput.value).toBe('')
    expect(stockSelect.value).toBe('all')
    expect(sortKeySelect.value).toBe('id')
    expect(sortDirSelect.value).toBe('asc')
    expect(resetButton.matches(':disabled')).toBe(true)
    expect(getVisibleProductIds()).toEqual(['201', '202', '203', '204'])
    expect(document.activeElement).toBe(searchInput)

    // Phase B: 입력 오류 상태에서 초기화 -> 오류 배너·aria-invalid 즉시 해소 및 전체 행 복원
    fireEvent.change(minPriceInput, { target: { value: 'invalid' } })
    fireEvent.change(maxPriceInput, { target: { value: '-10' } })
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.queryByRole('table')).toBeNull()
    expect(resetButton.matches(':disabled')).toBe(false)

    fireEvent.click(resetButton)

    expect(screen.queryByRole('alert')).toBeNull()
    expect(minPriceInput.value).toBe('')
    expect(maxPriceInput.value).toBe('')
    expect(minPriceInput.getAttribute('aria-invalid')).toBeNull()
    expect(maxPriceInput.getAttribute('aria-invalid')).toBeNull()
    expect(getVisibleProductIds()).toEqual(['201', '202', '203', '204'])
    expect(document.activeElement).toBe(searchInput)

    expect(controller.mocks.from.mock.calls.length).toBe(beforeFromCalls)
    expect(
      controller.getPendingSelectRequests('products_practice').length,
    ).toBe(beforeSelectCalls)
  })

  it('PRD-Q-11: 상품 검색·가격·재고·정렬·초기화 전 조작 중 추가 Supabase 호출 0건 및 명시적 새로고침 시 정확히 +1건 양성 대조를 검증한다 [V4-COM-01]', async () => {
    const controller = getController()
    renderProductList()
    await fetchProductsAndResolve(SYNTHETIC_PRODUCTS)

    const beforeFrom = controller.mocks.from.mock.calls.length
    const beforeSelect =
      controller.getPendingSelectRequests('products_practice').length
    const beforeHead = controller.getPendingHeadRequests().length

    const assertZeroDelta = () => {
      expect(controller.mocks.from.mock.calls.length).toBe(beforeFrom)
      expect(
        controller.getPendingSelectRequests('products_practice').length,
      ).toBe(beforeSelect)
      expect(controller.getPendingHeadRequests().length).toBe(beforeHead)
    }

    const toolbar = getProductToolbar()

    fireEvent.change(within(toolbar).getByLabelText('상품명 검색'), {
      target: { value: '키보드' },
    })
    assertZeroDelta()

    fireEvent.change(within(toolbar).getByLabelText('최소 가격(원)'), {
      target: { value: '10000' },
    })
    assertZeroDelta()

    fireEvent.change(within(toolbar).getByLabelText('최대 가격(원)'), {
      target: { value: '100000' },
    })
    assertZeroDelta()

    fireEvent.change(within(toolbar).getByLabelText('재고 상태'), {
      target: { value: 'in_stock' },
    })
    assertZeroDelta()

    fireEvent.change(within(toolbar).getByLabelText('정렬 기준'), {
      target: { value: 'price' },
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

    // 동일 세션 새로고침 전 활성 조건 설정 후 양성 대조(+1) 및 새 데이터 자동 재적용 검증
    fireEvent.change(within(toolbar).getByLabelText('재고 상태'), {
      target: { value: 'low_stock' },
    })
    assertZeroDelta()

    await refreshProductsAndResolve({
      data: MOCK_FIXTURES.products,
      error: null,
    })

    expect(controller.mocks.from.mock.calls.length).toBe(beforeFrom + 1)
    expect(
      controller.getPendingSelectRequests('products_practice').length,
    ).toBe(beforeSelect + 1)
    expect(controller.getPendingHeadRequests().length).toBe(beforeHead)
    // MOCK_FIXTURES.products: 8001(stock 12), 8002(stock 4) -> low_stock(1~5) 재적용으로 8002만 표시
    expect(getVisibleProductIds()).toEqual(['8002'])
  })

  it('PRD-Q-12: product_name/price/stock/created_at 전 필드가 null인 상품 행 포함 시 검색·필터·정렬·초기화 전 구간 무예외 및 최하단 배치를 검증한다 [V4-COM-06]', async () => {
    const nullFixtures = deepFreeze([
      {
        id: 901,
        product_name: '정상 키보드',
        price: 55000,
        stock: 8,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 909,
        product_name: null,
        price: null,
        stock: null,
        created_at: null,
      },
      {
        id: 902,
        product_name: '정상 마우스',
        price: 15000,
        stock: 0,
        created_at: '2026-01-02T00:00:00Z',
      },
    ])

    renderProductList()
    await fetchProductsAndResolve(nullFixtures)

    const toolbar = getProductToolbar()
    const searchInput = within(toolbar).getByLabelText('상품명 검색')
    const minPriceInput = within(toolbar).getByLabelText('최소 가격(원)')
    const stockSelect = within(toolbar).getByLabelText('재고 상태')
    const sortKeySelect = within(toolbar).getByLabelText('정렬 기준')
    const sortDirSelect = within(toolbar).getByLabelText('정렬 방향')

    // 검색: null 행 예외 없이 제외
    fireEvent.change(searchInput, { target: { value: '정상' } })
    expect(getVisibleProductIds()).toEqual(['901', '902'])
    fireEvent.change(searchInput, { target: { value: '' } })

    // 가격 필터 활성: null 행 예외 없이 제외
    fireEvent.change(minPriceInput, { target: { value: '0' } })
    expect(getVisibleProductIds()).toEqual(['901', '902'])
    fireEvent.change(minPriceInput, { target: { value: '' } })

    // 재고 필터: unknown에 909 포함, out_of_stock에 902만 포함
    fireEvent.change(stockSelect, { target: { value: 'unknown' } })
    expect(getVisibleProductIds()).toEqual(['909'])
    fireEvent.change(stockSelect, { target: { value: 'out_of_stock' } })
    expect(getVisibleProductIds()).toEqual(['902'])
    fireEvent.change(stockSelect, { target: { value: 'all' } })

    // 상품명·가격·재고 asc/desc 모두에서 전 필드 null 행(909)이 항상 최하단 유지
    for (const sortKey of ['product_name', 'price', 'stock']) {
      fireEvent.change(sortKeySelect, { target: { value: sortKey } })
      fireEvent.change(sortDirSelect, { target: { value: 'asc' } })
      const ascIds = getVisibleProductIds()
      expect(ascIds[ascIds.length - 1]).toBe('909')

      fireEvent.change(sortDirSelect, { target: { value: 'desc' } })
      const descIds = getVisibleProductIds()
      expect(descIds[descIds.length - 1]).toBe('909')
    }

    // 초기화 시 909 포함 전체 복원
    fireEvent.click(
      within(toolbar).getByRole('button', { name: '검색 조건 초기화' }),
    )
    expect(getVisibleProductIds()).toEqual(['901', '902', '909'])
  })
})

describe('ProductList 승인 UI·상태·접근성 계약 보강 통합 시험 (PRD-Q-S01 ~ PRD-Q-S02)', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('PRD-Q-S01: 실제 ProductList와 Deferred Promise로 idle/최초 loading/success/재조회 loading(7컨트롤 전수 disabled)/Auth Busy/API error 후 재조회 복원/원본 empty 상태를 검증한다 [UI-CL-02, AF-13BR-02, V4-COM-10, V4-COM-11, NET-Q-03]', async () => {
    const controller = getController()
    const { rerender } = renderProductList({ disabled: false })

    const assertAllSevenControlsDisabled = (toolbarEl, expectedDisabled) => {
      expect(
        within(toolbarEl).getByLabelText('상품명 검색').matches(':disabled'),
      ).toBe(expectedDisabled)
      expect(
        within(toolbarEl).getByLabelText('최소 가격(원)').matches(':disabled'),
      ).toBe(expectedDisabled)
      expect(
        within(toolbarEl).getByLabelText('최대 가격(원)').matches(':disabled'),
      ).toBe(expectedDisabled)
      expect(
        within(toolbarEl).getByLabelText('재고 상태').matches(':disabled'),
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
      screen.queryByRole('region', { name: '상품 검색 및 정렬 조건' }),
    ).toBeNull()

    // 2. 최초 loading (Deferred 대기) -> 툴바 미렌더링
    fireEvent.click(screen.getByRole('button', { name: '데이터 조회' }))
    const req1 = controller.getPendingSelectRequests('products_practice')
    expect(req1).toHaveLength(1)
    expect(
      screen.queryByRole('region', { name: '상품 검색 및 정렬 조건' }),
    ).toBeNull()

    // 3. success -> 툴바 활성 렌더링 및 조건 설정(hasActiveQuery=true 사전조건 확보)
    await act(async () => {
      req1[0].deferred.resolve({ data: SYNTHETIC_PRODUCTS, error: null })
    })
    const toolbar = getProductToolbar()
    fireEvent.change(within(toolbar).getByLabelText('상품명 검색'), {
      target: { value: 'Alpha' },
    })
    fireEvent.change(within(toolbar).getByLabelText('최소 가격(원)'), {
      target: { value: '10000' },
    })
    assertAllSevenControlsDisabled(toolbar, false)

    // 4. 기존 조회 성공 후 재조회 loading (Deferred 대기) -> 툴바 표시 유지 + 7컨트롤 전수 disabled
    fireEvent.click(screen.getByRole('button', { name: '데이터 새로고침' }))
    const req2 = controller.getPendingSelectRequests('products_practice')
    expect(req2).toHaveLength(2)
    const toolbarDuringRefresh = getProductToolbar()
    assertAllSevenControlsDisabled(toolbarDuringRefresh, true)

    // 재조회 완료 -> 조건·필터 결과·건수 문구 보존 및 7컨트롤 전수 활성 복원
    await act(async () => {
      req2[1].deferred.resolve({ data: SYNTHETIC_PRODUCTS, error: null })
    })
    const toolbarAfterRefresh = getProductToolbar()
    expect(within(toolbarAfterRefresh).getByLabelText('상품명 검색').value).toBe(
      'Alpha',
    )
    expect(
      within(toolbarAfterRefresh).getByLabelText('최소 가격(원)').value,
    ).toBe('10000')
    expect(getVisibleProductIds()).toEqual(['201'])
    expect(
      within(toolbarAfterRefresh).getByRole('status').textContent,
    ).toContain('전체 4건 중 1건 표시')
    assertAllSevenControlsDisabled(toolbarAfterRefresh, false)

    // 5. Auth Busy (disabled=true) -> 툴바 표시 유지 + 7컨트롤 전수 disabled
    rerender(
      <ProductList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={true}
      />,
    )
    const toolbarDuringBusy = getProductToolbar()
    assertAllSevenControlsDisabled(toolbarDuringBusy, true)

    // Auth Busy 해제 -> 조건·필터 결과·건수 문구 보존 및 7컨트롤 전수 활성 복원
    rerender(
      <ProductList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    const toolbarAfterBusy = getProductToolbar()
    expect(within(toolbarAfterBusy).getByLabelText('상품명 검색').value).toBe(
      'Alpha',
    )
    expect(
      within(toolbarAfterBusy).getByLabelText('최소 가격(원)').value,
    ).toBe('10000')
    expect(getVisibleProductIds()).toEqual(['201'])
    expect(within(toolbarAfterBusy).getByRole('status').textContent).toContain(
      '전체 4건 중 1건 표시',
    )
    assertAllSevenControlsDisabled(toolbarAfterBusy, false)

    // 6. 동일 세션 API error -> 툴바 숨김 및 API 오류 배너 표시, 후속 재조회 성공 시 기존 조건 자동 재적용(AF-13BR-02)
    await refreshProductsAndResolve({
      data: null,
      error: { message: '모의 상품 조회 오류', status: 500, code: 'PGRST500' },
    })
    expect(
      screen.queryByRole('region', { name: '상품 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain(
      '모의 상품 조회 오류',
    )

    await refreshProductsAndResolve({ data: SYNTHETIC_PRODUCTS, error: null })
    const toolbarAfterRecovery = getProductToolbar()
    expect(
      within(toolbarAfterRecovery).getByLabelText('상품명 검색').value,
    ).toBe('Alpha')
    expect(
      within(toolbarAfterRecovery).getByLabelText('최소 가격(원)').value,
    ).toBe('10000')
    expect(getVisibleProductIds()).toEqual(['201'])

    // 7. 원본 0건 (empty) -> 툴바 미렌더링 + 기존 V3.0 빈 응답 문구 보존
    await refreshProductsAndResolve({ data: [], error: null })
    expect(
      screen.queryByRole('region', { name: '상품 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(
      screen.getByText('조회된 상품 데이터가 없습니다. (0건)'),
    ).not.toBeNull()
  })

  it('PRD-Q-S02: 실제 ProductList의 .api-meta-bar -> .query-toolbar -> .table-scroll DOM 순서, 외부 배치, 시맨틱 레이블 및 기존 V3 문구 보존을 검증한다 [UI-CL-02, UI-CL-04, A11Y-Q-01, A11Y-Q-02, AF-13BR-03]', async () => {
    const { container } = renderProductList()
    await fetchProductsAndResolve(MOCK_FIXTURES.products)

    const metaBar = container.querySelector('.api-meta-bar')
    const toolbar = container.querySelector('.query-toolbar')
    const tableScroll = container.querySelector('.table-scroll')

    expect(metaBar).not.toBeNull()
    expect(toolbar).not.toBeNull()
    expect(tableScroll).not.toBeNull()

    // .query-toolbar가 .table-scroll 내부 자손이 아님
    expect(tableScroll.contains(toolbar)).toBe(false)

    // 실제 DOM 순서: .api-meta-bar -> .query-toolbar -> .table-scroll
    const metaBeforeToolbar =
      (metaBar.compareDocumentPosition(toolbar) &
        Node.DOCUMENT_POSITION_FOLLOWING) !==
      0
    const toolbarBeforeScroll =
      (toolbar.compareDocumentPosition(tableScroll) &
        Node.DOCUMENT_POSITION_FOLLOWING) !==
      0
    expect(metaBeforeToolbar).toBe(true)
    expect(toolbarBeforeScroll).toBe(true)

    // <form> 미사용, 초기화 버튼 type="button", 모든 입력/셀렉트 명시적 label 연결
    expect(toolbar.querySelector('form')).toBeNull()
    expect(
      within(toolbar)
        .getByRole('button', { name: '검색 조건 초기화' })
        .getAttribute('type'),
    ).toBe('button')
    expect(within(toolbar).getByLabelText('상품명 검색')).not.toBeNull()
    expect(within(toolbar).getByLabelText('최소 가격(원)')).not.toBeNull()
    expect(within(toolbar).getByLabelText('최대 가격(원)')).not.toBeNull()
    expect(within(toolbar).getByLabelText('재고 상태')).not.toBeNull()
    expect(within(toolbar).getByLabelText('정렬 기준')).not.toBeNull()
    expect(within(toolbar).getByLabelText('정렬 방향')).not.toBeNull()

    // 기존 .api-meta-bar 조회 건수 문구 보존
    expect(metaBar.textContent).toContain('조회 건수:')
    expect(metaBar.textContent).toContain('2건')

    // 원본 0건 응답 시 기존 빈 응답 문구 보존 및 툴바 미노출
    await refreshProductsAndResolve({ data: [], error: null })
    expect(container.querySelector('.query-toolbar')).toBeNull()
    expect(
      screen.getByText('조회된 상품 데이터가 없습니다. (0건)'),
    ).not.toBeNull()
  })

  it('PRD-Q-HR01A: minPrice > maxPrice 가격 역전 시 양쪽 가격 입력 요소 모두에 aria-invalid="true"가 부여됨을 검증한다 [CR-13HR-01, HR01-AC-01, HR01-AC-06, RV-13E2-02]', async () => {
    renderProductList()
    await fetchProductsAndResolve(SYNTHETIC_PRODUCTS)

    const toolbar = getProductToolbar()
    const minPriceInput = within(toolbar).getByLabelText('최소 가격(원)')
    const maxPriceInput = within(toolbar).getByLabelText('최대 가격(원)')

    fireEvent.change(minPriceInput, { target: { value: '100000' } })
    fireEvent.change(maxPriceInput, { target: { value: '50000' } })

    // 사전조건: 단일 role="alert" 교차 필드 역전 오류 실제 발생 확인
    const alerts = screen.getAllByRole('alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0].textContent).toContain(
      '최소 가격은 최대 가격보다 클 수 없습니다.',
    )

    // HR01-AC-01: 양쪽 입력 요소 모두 aria-invalid="true"
    expect(minPriceInput.getAttribute('aria-invalid')).toBe('true')
    expect(maxPriceInput.getAttribute('aria-invalid')).toBe('true')
  })

  it('PRD-Q-HR01B: 가격 역전 시 양쪽 입력 요소의 aria-describedby가 중복 없이 실제 DOM의 비공백 priceRange 오류 요소를 참조하고 단일 role=alert를 유지함을 검증한다 [CR-13HR-01, HR01-AC-01, HR01-AC-04, HR01-AC-06, RV-13E2-02]', async () => {
    renderProductList()
    await fetchProductsAndResolve(SYNTHETIC_PRODUCTS)

    const toolbar = getProductToolbar()
    const minPriceInput = within(toolbar).getByLabelText('최소 가격(원)')
    const maxPriceInput = within(toolbar).getByLabelText('최대 가격(원)')

    fireEvent.change(minPriceInput, { target: { value: '100000' } })
    fireEvent.change(maxPriceInput, { target: { value: '50000' } })

    // 사전조건: 단일 role="alert" 역전 오류 발생 확인
    const alerts = screen.getAllByRole('alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0].textContent).toContain(
      '최소 가격은 최대 가격보다 클 수 없습니다.',
    )

    // HR01-AC-01 & HR01-AC-04: 양쪽 입력창 aria-describedby DOM 무결성 및 비공백 오류 참조 확인
    for (const inputEl of [minPriceInput, maxPriceInput]) {
      const raw = (inputEl.getAttribute('aria-describedby') ?? '').trim()
      const ids = raw ? raw.split(/\s+/) : []
      expect(ids.length).toBeGreaterThanOrEqual(1)
      expect(new Set(ids).size).toBe(ids.length)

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
            '최소 가격은 최대 가격보다 클 수 없습니다.',
          )
        ) {
          hasRangeErrorRef = true
        }
      }
      expect(hasRangeErrorRef).toBe(true)
    }

    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })

  it('PRD-Q-HR01C: 가격 역전 오류 해소 및 검색 조건 초기화 후 교차 필드 aria-invalid·오류 참조 제거, 테이블 복원 및 추가 API 호출 0건을 검증한다 [CR-13HR-01, HR01-AC-05, HR01-AC-07, HR01-AC-08, HR01-AC-09]', async () => {
    const controller = getController()
    renderProductList()
    await fetchProductsAndResolve(SYNTHETIC_PRODUCTS)

    const toolbar = getProductToolbar()
    const minPriceInput = within(toolbar).getByLabelText('최소 가격(원)')
    const maxPriceInput = within(toolbar).getByLabelText('최대 가격(원)')
    const fromCountBefore = controller.mocks.from.mock.calls.length

    fireEvent.change(minPriceInput, { target: { value: '100000' } })
    fireEvent.change(maxPriceInput, { target: { value: '50000' } })

    // 무의미한 해소 통과 방지 사전조건: 교차 필드 ARIA 연결 활성화 확인
    expect(minPriceInput.getAttribute('aria-invalid')).toBe('true')
    expect(maxPriceInput.getAttribute('aria-invalid')).toBe('true')
    expect((minPriceInput.getAttribute('aria-describedby') ?? '').trim()).not.toBe(
      '',
    )
    expect((maxPriceInput.getAttribute('aria-describedby') ?? '').trim()).not.toBe(
      '',
    )

    // 1) 정상 범위로 해소 -> 교차 필드 aria-invalid 및 오류 참조 제거
    fireEvent.change(maxPriceInput, { target: { value: '250000' } })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(minPriceInput.getAttribute('aria-invalid')).toBeNull()
    expect(maxPriceInput.getAttribute('aria-invalid')).toBeNull()
    expect(minPriceInput.getAttribute('aria-describedby')).toBeNull()
    expect(maxPriceInput.getAttribute('aria-describedby')).toBeNull()
    expect(getVisibleProductIds()).toEqual(['204'])

    // 2) 재역전 후 검색 조건 초기화 -> 오류/ARIA 제거, 전체 테이블·건수 복원, 추가 API 0건
    fireEvent.change(maxPriceInput, { target: { value: '50000' } })
    expect(minPriceInput.getAttribute('aria-invalid')).toBe('true')
    fireEvent.click(
      within(toolbar).getByRole('button', { name: '검색 조건 초기화' }),
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(minPriceInput.getAttribute('aria-invalid')).toBeNull()
    expect(maxPriceInput.getAttribute('aria-invalid')).toBeNull()
    expect(minPriceInput.getAttribute('aria-describedby')).toBeNull()
    expect(maxPriceInput.getAttribute('aria-describedby')).toBeNull()
    expect(getVisibleProductIds()).toEqual(['201', '202', '203', '204'])
    expect(within(toolbar).getByRole('status').textContent).toContain(
      '전체 4건 중 4건 표시',
    )
    expect(controller.mocks.from.mock.calls.length).toBe(fromCountBefore)
  })

  it('PRD-Q-HR01D: [회귀 대조군] 개별 가격 형식 오류 시 해당 필드만 aria-invalid·개별 오류 ID가 연결되고 단일 role=alert가 유지됨을 검증한다 [CR-13HR-01, HR01-AC-06, HR01-AC-07, HR01-AC-09]', async () => {
    renderProductList()
    await fetchProductsAndResolve(SYNTHETIC_PRODUCTS)

    const toolbar = getProductToolbar()
    const minPriceInput = within(toolbar).getByLabelText('최소 가격(원)')
    const maxPriceInput = within(toolbar).getByLabelText('최대 가격(원)')

    fireEvent.change(minPriceInput, { target: { value: 'abc' } })
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(minPriceInput.getAttribute('aria-invalid')).toBe('true')
    expect(minPriceInput.getAttribute('aria-describedby')).toBe(
      'product-min-price-error',
    )
    expect(document.getElementById('product-min-price-error')).not.toBeNull()
    expect(maxPriceInput.getAttribute('aria-invalid')).toBeNull()
    expect(maxPriceInput.getAttribute('aria-describedby')).toBeNull()
  })
})
