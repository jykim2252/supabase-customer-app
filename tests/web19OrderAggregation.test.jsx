import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, within } from '@testing-library/react'
import { createMockSupabaseController } from './mockSupabase'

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
import { fetchOrders, summarizeOrders } from '../src/services/orderService'
import { formatCurrencyKRW, toFiniteNumber } from '../src/utils/formatters'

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
 * WEB-19 전용 정상 주문 3건 Fixture (CR-AG-01 기준)
 * - 노트북: 1,500,000원 × 1개 = 1,500,000원
 * - 모니터: 350,000원 × 2개 = 700,000원
 * - 키보드: 80,000원 × 3개 = 240,000원
 * - 합계: 3건, 6개, 2,440,000원
 */
const NORMAL_THREE_ORDERS = [
  {
    id: 101,
    customer_id: 1,
    product_id: 11,
    quantity: 1,
    ordered_at: '2026-03-01T01:00:00Z',
    customer: { name: '[MOCK] 홍길동' },
    product: { product_name: '[MOCK] 노트북', price: 1500000 },
  },
  {
    id: 102,
    customer_id: 2,
    product_id: 12,
    quantity: 2,
    ordered_at: '2026-03-02T02:00:00Z',
    customer: { name: '[MOCK] 김영희' },
    product: { product_name: '[MOCK] 모니터', price: 350000 },
  },
  {
    id: 103,
    customer_id: 3,
    product_id: 13,
    quantity: 3,
    ordered_at: '2026-03-03T03:00:00Z',
    customer: { name: '[MOCK] 이철수' },
    product: { product_name: '[MOCK] 키보드', price: 80000 },
  },
]

/**
 * 실제 OrderList 컴포넌트를 렌더링하고 조회 버튼을 클릭해 Mock 응답을 주입하는 헬퍼
 *
 * @param {object} responsePayload Mock Supabase 응답 또는 Error 인스턴스
 * @param {{ reject?: boolean }} [options]
 */
async function renderOrderListAndResolve(responsePayload, { reject = false } = {}) {
  const controller = getController()
  const view = render(
    <OrderList
      sessionVersion={1}
      getCurrentSessionVersion={() => 1}
      disabled={false}
    />,
  )

  fireEvent.click(within(view.container).getByRole('button', { name: '데이터 조회' }))
  const pending = controller.getPendingSelectRequests('orders_practice')
  expect(pending).toHaveLength(1)

  await act(async () => {
    if (reject) {
      pending[0].deferred.reject(responsePayload)
    } else {
      pending[0].deferred.resolve(responsePayload)
    }
  })

  return { ...view, controller }
}

/**
 * 집계 섹션 내부에서 라벨 텍스트에 해당하는 요약 카드 DOM 요소를 반환한다.
 *
 * @param {HTMLElement} container
 * @param {string} cardLabel
 */
function getSummaryCard(container, cardLabel) {
  const summarySection = within(container).getByLabelText(
    '주문 금액 및 수량 집계 정보',
  )
  const labelNode = within(summarySection).getByText(cardLabel)
  const card = labelNode.closest('.order-summary-card')
  if (!card) {
    throw new Error(`집계 카드를 찾을 수 없습니다: ${cardLabel}`)
  }
  return card
}

describe('WEB-19 불완전 주문 데이터 처리 및 집계 정확성 Mock 자동화 시험 (AG-01~AG-08)', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('WEB-19-GUARD: Mock 환경에서 실제 원격 fetch 차단 가드가 활성화되어 있다', () => {
    expect(() => fetch('https://example.invalid/rest/v1/orders_practice')).toThrow(
      '모의 시험 환경에서는 실제 네트워크 요청이 금지되어 있습니다',
    )
  })

  describe('AG-01 / CR-AG-01: 정상 주문 3건, 전체 수량 6개, 총금액 2,440,000원 정량적 검증', () => {
    it('WEB-19-AG01: 정상 주문 3건의 행별 금액과 집계 카드(3건, 6개, 2,440,000원)를 정확히 계산·표시한다', async () => {
      const { container } = await renderOrderListAndResolve({
        data: NORMAL_THREE_ORDERS,
        error: null,
        status: 200,
      })

      // 1. 메타 상태 및 집계 카드 영역별 정량적 검증
      expect(within(container).getByText('데이터 조회 성공')).toBeTruthy()

      const countCard = getSummaryCard(container, '전체 주문 건수')
      expect(within(countCard).getByText('3건')).toBeTruthy()

      const qtyCard = getSummaryCard(container, '전체 주문 수량')
      expect(within(qtyCard).getByText('6개')).toBeTruthy()
      expect(within(qtyCard).getByText('전체 주문 수량 합계')).toBeTruthy()

      const amountCard = getSummaryCard(
        container,
        '총 주문 금액 (현재 상품 가격 기준)',
      )
      expect(within(amountCard).getByText('2,440,000원')).toBeTruthy()
      expect(within(amountCard).queryByText('불완전한 합계')).toBeNull()
      expect(within(container).queryByText('불완전한 합계 주의')).toBeNull()
      expect(within(container).queryByRole('alert')).toBeNull()

      // 2. 테이블 각 행의 개별 셀 검증
      const table = within(container).getByRole('table')
      const rows = within(table).getAllByRole('row').slice(1)
      expect(rows).toHaveLength(3)

      const row1Cells = within(rows[0]).getAllByRole('cell')
      expect(row1Cells[0].textContent).toBe('101')
      expect(row1Cells[1].textContent).toBe('[MOCK] 홍길동')
      expect(row1Cells[2].textContent).toBe('[MOCK] 노트북')
      expect(row1Cells[3].textContent).toBe('1,500,000원')
      expect(row1Cells[4].textContent).toBe('1개')
      expect(row1Cells[5].textContent).toBe('1,500,000원')

      const row2Cells = within(rows[1]).getAllByRole('cell')
      expect(row2Cells[0].textContent).toBe('102')
      expect(row2Cells[1].textContent).toBe('[MOCK] 김영희')
      expect(row2Cells[2].textContent).toBe('[MOCK] 모니터')
      expect(row2Cells[3].textContent).toBe('350,000원')
      expect(row2Cells[4].textContent).toBe('2개')
      expect(row2Cells[5].textContent).toBe('700,000원')

      const row3Cells = within(rows[2]).getAllByRole('cell')
      expect(row3Cells[0].textContent).toBe('103')
      expect(row3Cells[1].textContent).toBe('[MOCK] 이철수')
      expect(row3Cells[2].textContent).toBe('[MOCK] 키보드')
      expect(row3Cells[3].textContent).toBe('80,000원')
      expect(row3Cells[4].textContent).toBe('3개')
      expect(row3Cells[5].textContent).toBe('240,000원')

      // 3. 실제 운영 서비스(fetchOrders + summarizeOrders) 정량 필드 직접 검증
      const controller = getController()
      const servicePromise = fetchOrders()
      const reqs = controller.getPendingSelectRequests('orders_practice')
      reqs[reqs.length - 1].deferred.resolve({
        data: NORMAL_THREE_ORDERS,
        error: null,
        status: 200,
      })
      const serviceResult = await servicePromise
      const summary = summarizeOrders(serviceResult.data)

      expect(summary).toEqual({
        totalOrderCount: 3,
        totalQuantity: 6,
        validQuantityCount: 3,
        missingQuantityCount: 0,
        isQuantityIncomplete: false,
        totalAmount: 2440000,
        calculatedAmountCount: 3,
        missingAmountCount: 0,
        isAmountIncomplete: false,
      })
    })
  })

  describe('AG-02 / CR-AG-02: 실제 0원 상품과 단가 null 상품의 엄격한 구분', () => {
    it('WEB-19-AG02A: 상품 단가가 null인 주문만 존재할 때 0원으로 오계산하지 않고 미확인으로 표시한다', async () => {
      const nullPriceOrders = [
        {
          id: 201,
          customer_id: 1,
          product_id: 21,
          quantity: 2,
          ordered_at: '2026-03-04T01:00:00Z',
          customer: { name: '[MOCK] 홍길동' },
          product: { product_name: '[MOCK] 단가미등록상품', price: null },
        },
      ]

      const { container } = await renderOrderListAndResolve({
        data: nullPriceOrders,
        error: null,
        status: 200,
      })

      const rows = within(within(container).getByRole('table'))
        .getAllByRole('row')
        .slice(1)
      const cells = within(rows[0]).getAllByRole('cell')
      expect(cells[2].textContent).toBe('[MOCK] 단가미등록상품')
      expect(cells[3].textContent).toBe('미확인')
      expect(cells[4].textContent).toBe('2개')
      expect(cells[5].textContent).toBe('미확인')

      const amountCard = getSummaryCard(
        container,
        '총 주문 금액 (현재 상품 가격 기준)',
      )
      expect(within(amountCard).getByText('미확인')).toBeTruthy()
      expect(within(amountCard).getByText('불완전한 합계')).toBeTruthy()
      expect(
        within(amountCard).getByText(
          '전체 1건 모두 단가/수량 미확인으로 합계 산출 불가',
        ),
      ).toBeTruthy()
      expect(within(container).queryByText('0원')).toBeNull()
    })

    it('WEB-19-AG02B: 실제 단가가 숫자 0인 주문만 존재할 때 정상적인 0원으로 계산하고 불완전 합계로 오인하지 않는다', async () => {
      const zeroPriceOrders = [
        {
          id: 202,
          customer_id: 1,
          product_id: 22,
          quantity: 3,
          ordered_at: '2026-03-04T02:00:00Z',
          customer: { name: '[MOCK] 홍길동' },
          product: { product_name: '[MOCK] 무료사은품', price: 0 },
        },
        {
          id: 203,
          customer_id: 2,
          product_id: 23,
          quantity: 2,
          ordered_at: '2026-03-04T03:00:00Z',
          customer: { name: '[MOCK] 김영희' },
          product: { product_name: '[MOCK] 문자열0원상품', price: '0' },
        },
      ]

      const { container } = await renderOrderListAndResolve({
        data: zeroPriceOrders,
        error: null,
        status: 200,
      })

      const rows = within(within(container).getByRole('table'))
        .getAllByRole('row')
        .slice(1)
      expect(within(rows[0]).getAllByRole('cell')[3].textContent).toBe('0원')
      expect(within(rows[0]).getAllByRole('cell')[5].textContent).toBe('0원')
      expect(within(rows[1]).getAllByRole('cell')[3].textContent).toBe('0원')
      expect(within(rows[1]).getAllByRole('cell')[5].textContent).toBe('0원')

      const countCard = getSummaryCard(container, '전체 주문 건수')
      expect(within(countCard).getByText('2건')).toBeTruthy()

      const qtyCard = getSummaryCard(container, '전체 주문 수량')
      expect(within(qtyCard).getByText('5개')).toBeTruthy()

      const amountCard = getSummaryCard(
        container,
        '총 주문 금액 (현재 상품 가격 기준)',
      )
      expect(within(amountCard).getByText('0원')).toBeTruthy()
      expect(within(amountCard).queryByText('미확인')).toBeNull()
      expect(within(amountCard).queryByText('불완전한 합계')).toBeNull()
      expect(within(container).queryByText('불완전한 합계 주의')).toBeNull()
    })
  })

  describe('AG-03 & AG-04 / CR-AG-03: 고객·상품 관계 데이터의 다양한 반환 구조 검증', () => {
    it('WEB-19-AG03: 상품 관계 데이터가 배열·null·undefined·빈배열·비정상 구조일 때 안전 처리한다', async () => {
      const mixedProductRelationOrders = [
        {
          id: 301,
          quantity: 2,
          ordered_at: '2026-03-05T01:00:00Z',
          customer: [{ name: '[MOCK] 배열고객' }],
          product: [{ product_name: '[MOCK] 배열상품', price: 100000 }],
        },
        {
          id: 302,
          quantity: 1,
          ordered_at: '2026-03-05T02:00:00Z',
          customer: { name: '[MOCK] 정상고객A' },
          product: null,
        },
        {
          id: 303,
          quantity: 1,
          ordered_at: '2026-03-05T03:00:00Z',
          customer: { name: '[MOCK] 정상고객B' },
          product: undefined,
        },
        {
          id: 304,
          quantity: 1,
          ordered_at: '2026-03-05T04:00:00Z',
          customer: { name: '[MOCK] 정상고객C' },
          product: [],
        },
        {
          id: 305,
          quantity: 1,
          ordered_at: '2026-03-05T05:00:00Z',
          customer: { name: '[MOCK] 정상고객D' },
          product: 'broken-primitive-relation',
        },
        {
          id: 306,
          quantity: 1,
          ordered_at: '2026-03-05T06:00:00Z',
          customer: { name: '[MOCK] 정상고객E' },
          product: [null],
        },
      ]

      const { container } = await renderOrderListAndResolve({
        data: mixedProductRelationOrders,
        error: null,
        status: 200,
      })

      const rows = within(within(container).getByRole('table'))
        .getAllByRole('row')
        .slice(1)
      expect(rows).toHaveLength(6)

      // 행 1: 배열로 감싼 정상 관계 객체 추출 검증
      const r1 = within(rows[0]).getAllByRole('cell')
      expect(r1[1].textContent).toBe('[MOCK] 배열고객')
      expect(r1[2].textContent).toBe('[MOCK] 배열상품')
      expect(r1[3].textContent).toBe('100,000원')
      expect(r1[5].textContent).toBe('200,000원')

      // 행 2~6: null, undefined, [], 원시값, [null] 모두 상품명·단가·주문금액 미확인
      for (const idx of [1, 2, 3, 4, 5]) {
        const cells = within(rows[idx]).getAllByRole('cell')
        expect(cells[2].textContent).toBe('미확인')
        expect(cells[3].textContent).toBe('미확인')
        expect(cells[5].textContent).toBe('미확인')
      }

      const amountCard = getSummaryCard(
        container,
        '총 주문 금액 (현재 상품 가격 기준)',
      )
      expect(within(amountCard).getByText('200,000원')).toBeTruthy()
      expect(within(amountCard).getByText('불완전한 합계')).toBeTruthy()
      expect(
        within(amountCard).getByText(
          '전체 6건 중 5건 금액 미확인 · 1건 기준 불완전 합계',
        ),
      ).toBeTruthy()
    })

    it('WEB-19-AG04: 고객 관계 데이터만 null·undefined·빈배열·비정상 구조여도 금액과 수량 집계는 정상 유지된다', async () => {
      const missingCustomerOrders = [
        {
          id: 401,
          quantity: 1,
          ordered_at: '2026-03-06T01:00:00Z',
          customer: null,
          product: { product_name: '[MOCK] 노트북', price: 1500000 },
        },
        {
          id: 402,
          quantity: 2,
          ordered_at: '2026-03-06T02:00:00Z',
          customer: undefined,
          product: { product_name: '[MOCK] 모니터', price: 350000 },
        },
        {
          id: 403,
          quantity: 3,
          ordered_at: '2026-03-06T03:00:00Z',
          customer: [],
          product: { product_name: '[MOCK] 키보드', price: 80000 },
        },
        {
          id: 404,
          quantity: 1,
          ordered_at: '2026-03-06T04:00:00Z',
          customer: { name: '   ' },
          product: { product_name: '[MOCK] 마우스', price: 60000 },
        },
      ]

      const { container } = await renderOrderListAndResolve({
        data: missingCustomerOrders,
        error: null,
        status: 200,
      })

      const rows = within(within(container).getByRole('table'))
        .getAllByRole('row')
        .slice(1)
      expect(rows).toHaveLength(4)

      for (let i = 0; i < 4; i += 1) {
        expect(within(rows[i]).getAllByRole('cell')[1].textContent).toBe('미확인')
      }
      expect(within(rows[0]).getAllByRole('cell')[5].textContent).toBe('1,500,000원')
      expect(within(rows[1]).getAllByRole('cell')[5].textContent).toBe('700,000원')
      expect(within(rows[2]).getAllByRole('cell')[5].textContent).toBe('240,000원')
      expect(within(rows[3]).getAllByRole('cell')[5].textContent).toBe('60,000원')

      const countCard = getSummaryCard(container, '전체 주문 건수')
      expect(within(countCard).getByText('4건')).toBeTruthy()

      const qtyCard = getSummaryCard(container, '전체 주문 수량')
      expect(within(qtyCard).getByText('7개')).toBeTruthy()

      const amountCard = getSummaryCard(
        container,
        '총 주문 금액 (현재 상품 가격 기준)',
      )
      expect(within(amountCard).getByText('2,500,000원')).toBeTruthy()
      expect(within(amountCard).queryByText('불완전한 합계')).toBeNull()
    })
  })

  describe('AG-05 / CR-AG-04: 숫자 유효성 및 오버플로우·방어적 경계값 검증', () => {
    it('WEB-19-AG05A: toFiniteNumber가 모든 비유효 타입과 유효 숫자·문자열을 정확히 분류한다', () => {
      // 비유효 입력값 → 모두 null
      expect(toFiniteNumber(null)).toBeNull()
      expect(toFiniteNumber(undefined)).toBeNull()
      expect(toFiniteNumber(Number.NaN)).toBeNull()
      expect(toFiniteNumber(Number.POSITIVE_INFINITY)).toBeNull()
      expect(toFiniteNumber(Number.NEGATIVE_INFINITY)).toBeNull()
      expect(toFiniteNumber('')).toBeNull()
      expect(toFiniteNumber('   ')).toBeNull()
      expect(toFiniteNumber('abc')).toBeNull()
      expect(toFiniteNumber('12,000원')).toBeNull()
      expect(toFiniteNumber('NaN')).toBeNull()
      expect(toFiniteNumber('Infinity')).toBeNull()
      expect(toFiniteNumber(true)).toBeNull()
      expect(toFiniteNumber(false)).toBeNull()
      expect(toFiniteNumber({})).toBeNull()
      expect(toFiniteNumber([])).toBeNull()
      expect(toFiniteNumber([100])).toBeNull()

      // 유효 입력값 → 유한 숫자 반환
      expect(toFiniteNumber(0)).toBe(0)
      expect(toFiniteNumber('0')).toBe(0)
      expect(toFiniteNumber('1500000')).toBe(1500000)
      expect(toFiniteNumber('  350000  ')).toBe(350000)
      expect(toFiniteNumber(80000)).toBe(80000)
    })

    it('WEB-19-AG05B: OrderList에 undefined·NaN·Infinity·비유효 문자열·유효 숫자 문자열이 혼재할 때 안전하게 계산·표시한다', async () => {
      const invalidNumericOrders = [
        {
          id: 501,
          quantity: '2',
          ordered_at: '2026-03-07T01:00:00Z',
          customer: { name: '[MOCK] 문자열정상' },
          product: { product_name: '[MOCK] 문자열가격상품', price: '12000' },
        },
        {
          id: 502,
          quantity: 1,
          ordered_at: '2026-03-07T02:00:00Z',
          customer: { name: '[MOCK] NaN테스트' },
          product: { product_name: '[MOCK] NaN가격', price: Number.NaN },
        },
        {
          id: 503,
          quantity: 1,
          ordered_at: '2026-03-07T03:00:00Z',
          customer: { name: '[MOCK] Inf테스트' },
          product: { product_name: '[MOCK] Inf가격', price: Number.POSITIVE_INFINITY },
        },
        {
          id: 504,
          quantity: 1,
          ordered_at: '2026-03-07T04:00:00Z',
          customer: { name: '[MOCK] 비유효문자' },
          product: { product_name: '[MOCK] 문자오류가격', price: 'invalid-price' },
        },
        {
          id: 505,
          quantity: undefined,
          ordered_at: '2026-03-07T05:00:00Z',
          customer: { name: '[MOCK] 수량없음' },
          product: { product_name: '[MOCK] 정상단가', price: 50000 },
        },
      ]

      const { container } = await renderOrderListAndResolve({
        data: invalidNumericOrders,
        error: null,
        status: 200,
      })

      const rows = within(within(container).getByRole('table'))
        .getAllByRole('row')
        .slice(1)
      expect(rows).toHaveLength(5)

      // 행 1: 문자열 가격 '12000' × 문자열 수량 '2' = 24,000원
      expect(within(rows[0]).getAllByRole('cell')[3].textContent).toBe('12,000원')
      expect(within(rows[0]).getAllByRole('cell')[4].textContent).toBe('2개')
      expect(within(rows[0]).getAllByRole('cell')[5].textContent).toBe('24,000원')

      // 행 2~4: NaN, Infinity, 비유효 문자열 단가 → 단가·금액 모두 미확인
      for (const idx of [1, 2, 3]) {
        expect(within(rows[idx]).getAllByRole('cell')[3].textContent).toBe('미확인')
        expect(within(rows[idx]).getAllByRole('cell')[5].textContent).toBe('미확인')
      }

      // 행 5: 수량 undefined → 단가는 50,000원, 수량·금액은 미확인
      expect(within(rows[4]).getAllByRole('cell')[3].textContent).toBe('50,000원')
      expect(within(rows[4]).getAllByRole('cell')[4].textContent).toBe('미확인')
      expect(within(rows[4]).getAllByRole('cell')[5].textContent).toBe('미확인')

      const qtyCard = getSummaryCard(container, '전체 주문 수량')
      expect(within(qtyCard).getByText('5개')).toBeTruthy()
      expect(
        within(qtyCard).getByText('수량 미확인 1건 제외 (불완전 합계)'),
      ).toBeTruthy()

      const amountCard = getSummaryCard(
        container,
        '총 주문 금액 (현재 상품 가격 기준)',
      )
      expect(within(amountCard).getByText('24,000원')).toBeTruthy()
      expect(within(amountCard).getByText('불완전한 합계')).toBeTruthy()
    })

    it('WEB-19-AG05C [방어적 경계 시험]: 개별 곱셈 오버플로우, 누적 합계 Infinity, 안전 정수 초과, 음수·소수점 경계 동작을 관측·기록한다', async () => {
      const controller = getController()

      // 1. 개별 주문 금액 곱셈 오버플로우 (1e308 * 2 = Infinity)
      const overflowSinglePromise = fetchOrders()
      const req1 = controller.getPendingSelectRequests('orders_practice').at(-1)
      req1.deferred.resolve({
        data: [
          {
            id: 601,
            quantity: 2,
            ordered_at: '2026-03-08T01:00:00Z',
            customer: { name: '[MOCK] 오버플로우' },
            product: { product_name: '[MOCK] 초대형가격', price: 1e308 },
          },
        ],
        error: null,
        status: 200,
      })
      const singleRes = await overflowSinglePromise
      // 현재 구현 관측: normalizeOrderRow는 Infinity 반환, summarizeOrders·formatCurrencyKRW는 비유한 차단
      expect(Number.isFinite(singleRes.data[0].calculatedAmount)).toBe(false)
      expect(formatCurrencyKRW(singleRes.data[0].calculatedAmount)).toBe('미확인')
      const singleSummary = summarizeOrders(singleRes.data)
      expect(singleSummary.totalAmount).toBeNull()
      expect(singleSummary.missingAmountCount).toBe(1)
      expect(singleSummary.isAmountIncomplete).toBe(true)

      // 2. 개별 금액은 유한하지만 누적 합계가 Infinity가 되는 경우 (1e308 + 1e308 = Infinity)
      const cumulativeOverflowSummary = summarizeOrders([
        { quantity: 1, calculatedAmount: 1e308 },
        { quantity: 1, calculatedAmount: 1e308 },
      ])
      // 현재 구현 결함 관측(AG-OBS-04): 누적 합계가 Infinity여도 isAmountIncomplete=false로 반환됨
      expect(cumulativeOverflowSummary.totalAmount).toBe(Number.POSITIVE_INFINITY)
      expect(cumulativeOverflowSummary.isAmountIncomplete).toBe(false)
      expect(formatCurrencyKRW(cumulativeOverflowSummary.totalAmount)).toBe('미확인')

      // 3. JavaScript 안전 정수 범위(Number.MAX_SAFE_INTEGER) 초과 관측
      const unsafeSummary = summarizeOrders([
        { quantity: 1, calculatedAmount: Number.MAX_SAFE_INTEGER },
        { quantity: 1, calculatedAmount: 2 },
      ])
      expect(Number.isSafeInteger(unsafeSummary.totalAmount)).toBe(false)

      // 4. 음수 단가, 음수 수량, 소수점 수량 (기술적 유한 숫자 허용 vs DB 업무 제약 구분 관측)
      expect(toFiniteNumber(-5000)).toBe(-5000)
      expect(toFiniteNumber(-2)).toBe(-2)
      expect(toFiniteNumber(1.5)).toBe(1.5)
    })
  })

  describe('AG-06 / CR-AG-05: 불완전 집계의 정량적 검증 (부분 합계·전체 누락·수량 누락)', () => {
    it('WEB-19-AG06A: 정상 2건 + 단가 null 키보드 1건 시 건수 3건, 수량 6개, 부분 합계 2,200,000원 및 불완전 경고를 표시한다', async () => {
      const partialMissingPriceOrders = [
        NORMAL_THREE_ORDERS[0], // 노트북 1,500,000 × 1
        NORMAL_THREE_ORDERS[1], // 모니터 350,000 × 2
        {
          ...NORMAL_THREE_ORDERS[2], // 키보드 수량 3개, 단가 null
          product: { product_name: '[MOCK] 키보드', price: null },
        },
      ]

      const { container } = await renderOrderListAndResolve({
        data: partialMissingPriceOrders,
        error: null,
        status: 200,
      })

      const countCard = getSummaryCard(container, '전체 주문 건수')
      expect(within(countCard).getByText('3건')).toBeTruthy()

      const qtyCard = getSummaryCard(container, '전체 주문 수량')
      expect(within(qtyCard).getByText('6개')).toBeTruthy()
      expect(within(qtyCard).getByText('전체 주문 수량 합계')).toBeTruthy()

      const amountCard = getSummaryCard(
        container,
        '총 주문 금액 (현재 상품 가격 기준)',
      )
      expect(within(amountCard).getByText('2,200,000원')).toBeTruthy()
      expect(within(amountCard).getByText('불완전한 합계')).toBeTruthy()
      expect(
        within(amountCard).getByText(
          '전체 3건 중 1건 금액 미확인 · 2건 기준 불완전 합계',
        ),
      ).toBeTruthy()

      expect(within(container).getByText('불완전한 합계 주의')).toBeTruthy()
      expect(
        within(container).getByText(
          '일부 주문의 금액을 계산할 수 없어 총 주문 금액이 불완전합니다',
        ),
      ).toBeTruthy()
      expect(within(container).queryByText('0원')).toBeNull()

      const rows = within(within(container).getByRole('table'))
        .getAllByRole('row')
        .slice(1)
      const keyboardCells = within(rows[2]).getAllByRole('cell')
      expect(keyboardCells[2].textContent).toBe('[MOCK] 키보드')
      expect(keyboardCells[3].textContent).toBe('미확인')
      expect(keyboardCells[4].textContent).toBe('3개')
      expect(keyboardCells[5].textContent).toBe('미확인')
    })

    it('WEB-19-AG06B: 일부 및 전체 주문 수량 누락 시 수량·금액 모두 불완전 집계로 처리하고 0원·0개로 오표시하지 않는다', async () => {
      // 케이스 1: 일부 수량 누락 (정상 2건 + 수량 null 1건)
      const partialMissingQtyOrders = [
        NORMAL_THREE_ORDERS[0], // 수량 1, 1,500,000원
        NORMAL_THREE_ORDERS[1], // 수량 2, 700,000원
        {
          ...NORMAL_THREE_ORDERS[2],
          quantity: null,
        },
      ]

      const partialView = await renderOrderListAndResolve({
        data: partialMissingQtyOrders,
        error: null,
        status: 200,
      })

      const partialQtyCard = getSummaryCard(partialView.container, '전체 주문 수량')
      expect(within(partialQtyCard).getByText('3개')).toBeTruthy()
      expect(
        within(partialQtyCard).getByText('수량 미확인 1건 제외 (불완전 합계)'),
      ).toBeTruthy()

      const partialAmountCard = getSummaryCard(
        partialView.container,
        '총 주문 금액 (현재 상품 가격 기준)',
      )
      expect(within(partialAmountCard).getByText('2,200,000원')).toBeTruthy()
      expect(within(partialAmountCard).getByText('불완전한 합계')).toBeTruthy()
      partialView.unmount()

      // 케이스 2: 전체 수량 누락 (2건 모두 quantity: null)
      getController().reset()
      const allMissingQtyOrders = [
        { ...NORMAL_THREE_ORDERS[0], quantity: null },
        { ...NORMAL_THREE_ORDERS[1], quantity: null },
      ]

      const allMissingView = await renderOrderListAndResolve({
        data: allMissingQtyOrders,
        error: null,
        status: 200,
      })

      const allQtyCard = getSummaryCard(allMissingView.container, '전체 주문 수량')
      expect(within(allQtyCard).getByText('미확인')).toBeTruthy()
      expect(
        within(allQtyCard).getByText('수량 미확인 2건 제외 (불완전 합계)'),
      ).toBeTruthy()

      const allAmountCard = getSummaryCard(
        allMissingView.container,
        '총 주문 금액 (현재 상품 가격 기준)',
      )
      expect(within(allAmountCard).getByText('미확인')).toBeTruthy()
      expect(within(allAmountCard).getByText('불완전한 합계')).toBeTruthy()
      expect(within(allMissingView.container).queryByText('0개')).toBeNull()
      expect(within(allMissingView.container).queryByText('0원')).toBeNull()
    })
  })

  describe('AG-07 & AG-08 / CR-AG-06: 0건 조회, API 오류(403/500/네트워크 예외) 구분 및 동일 컴포넌트 정상 복구', () => {
    it('WEB-19-AG07: 정상 HTTP 200 및 빈 배열(0건) 반환 시 조회 결과 없음을 표시하고 집계 카드를 렌더링하지 않는다', async () => {
      const { container } = await renderOrderListAndResolve({
        data: [],
        error: null,
        status: 200,
      })

      expect(within(container).getByText('조회 결과 없음')).toBeTruthy()
      expect(within(container).getByText('0건')).toBeTruthy()
      expect(
        within(container).getByText('조회된 주문 데이터가 없습니다. (0건)'),
      ).toBeTruthy()
      expect(within(container).queryByLabelText('주문 금액 및 수량 집계 정보')).toBeNull()
      expect(within(container).queryByRole('alert')).toBeNull()
      expect(within(container).queryByText('API 조회 실패')).toBeNull()
    })

    it('WEB-19-AG08A: HTTP 403 권한 오류 시 정상 0건·0원으로 오표시하지 않고 API 조회 실패로 구분 표시한다', async () => {
      const { container } = await renderOrderListAndResolve({
        data: null,
        error: { message: 'permission denied for table orders_practice', code: '42501' },
        status: 403,
      })

      expect(within(container).getByText('API 조회 실패')).toBeTruthy()
      const alertBanner = within(container).getByRole('alert')
      expect(
        within(alertBanner).getByText(
          '접근 권한이 없어 데이터를 조회할 수 없습니다. 로그인 세션 및 권한을 확인해 주세요.',
        ),
      ).toBeTruthy()
      expect(within(alertBanner).getByText('HTTP 403 · 오류 코드: 42501')).toBeTruthy()

      expect(within(container).queryByText('조회 결과 없음')).toBeNull()
      expect(within(container).queryByText('0건')).toBeNull()
      expect(within(container).queryByText('0원')).toBeNull()
      expect(within(container).queryByLabelText('주문 금액 및 수량 집계 정보')).toBeNull()
    })

    it('WEB-19-AG08B: HTTP 500 오류 발생 후 재마운트 없이 동일 컴포넌트에서 정상 재조회로 3건·6개·2,440,000원을 복구한다', async () => {
      const { container, controller } = await renderOrderListAndResolve({
        data: null,
        error: { message: 'Internal Server Error', code: '500' },
        status: 500,
      })

      // 1. HTTP 500 실패 상태 검증
      expect(within(container).getByText('API 조회 실패')).toBeTruthy()
      const alertBanner = within(container).getByRole('alert')
      expect(within(alertBanner).getByText('HTTP 500 · 오류 코드: 500')).toBeTruthy()
      expect(within(container).queryByText('조회 결과 없음')).toBeNull()
      expect(within(container).queryByText('0건')).toBeNull()
      expect(within(container).queryByLabelText('주문 금액 및 수량 집계 정보')).toBeNull()

      // 2. 동일 컴포넌트 인스턴스에서 새로고침 클릭 (재마운트·F5 없음)
      const refreshBtn = within(container).getByRole('button', {
        name: '데이터 새로고침',
      })
      expect(refreshBtn.disabled).toBe(false)
      fireEvent.click(refreshBtn)

      const requests = controller.getPendingSelectRequests('orders_practice')
      expect(requests).toHaveLength(2)

      await act(async () => {
        requests[1].deferred.resolve({
          data: NORMAL_THREE_ORDERS,
          error: null,
          status: 200,
        })
      })

      // 3. 복구 이후 오류 배너 제거 및 정상 3건·6개·2,440,000원 표시 검증
      expect(within(container).queryByRole('alert')).toBeNull()
      expect(within(container).getByText('데이터 조회 성공')).toBeTruthy()
      expect(
        within(getSummaryCard(container, '전체 주문 건수')).getByText('3건'),
      ).toBeTruthy()
      expect(
        within(getSummaryCard(container, '전체 주문 수량')).getByText('6개'),
      ).toBeTruthy()
      expect(
        within(
          getSummaryCard(container, '총 주문 금액 (현재 상품 가격 기준)'),
        ).getByText('2,440,000원'),
      ).toBeTruthy()
    })

    it('WEB-19-AG08C: 네트워크 예외 발생 후 동일 컴포넌트에서 정상 재조회로 복구한다', async () => {
      const { container, controller } = await renderOrderListAndResolve(
        new TypeError('Failed to fetch'),
        { reject: true },
      )

      // 1. 네트워크 예외 실패 상태 검증
      expect(within(container).getByText('API 조회 실패')).toBeTruthy()
      const alertBanner = within(container).getByRole('alert')
      expect(
        within(alertBanner).getByText(
          '네트워크 연결 오류로 데이터를 불러오지 못했습니다.',
        ),
      ).toBeTruthy()
      expect(within(alertBanner).getByText('오류 코드: NETWORK_ERROR')).toBeTruthy()
      expect(within(container).queryByText('조회 결과 없음')).toBeNull()
      expect(within(container).queryByText('0건')).toBeNull()
      expect(within(container).queryByLabelText('주문 금액 및 수량 집계 정보')).toBeNull()

      // 2. 동일 컴포넌트에서 데이터 조회 재실행으로 정상 복구 검증
      fireEvent.click(
        within(container).getByRole('button', { name: '데이터 조회' }),
      )
      const requests = controller.getPendingSelectRequests('orders_practice')
      expect(requests).toHaveLength(2)

      await act(async () => {
        requests[1].deferred.resolve({
          data: NORMAL_THREE_ORDERS,
          error: null,
          status: 200,
        })
      })

      expect(within(container).queryByRole('alert')).toBeNull()
      expect(within(container).getByText('데이터 조회 성공')).toBeTruthy()
      expect(
        within(getSummaryCard(container, '전체 주문 건수')).getByText('3건'),
      ).toBeTruthy()
      expect(
        within(getSummaryCard(container, '전체 주문 수량')).getByText('6개'),
      ).toBeTruthy()
      expect(
        within(
          getSummaryCard(container, '총 주문 금액 (현재 상품 가격 기준)'),
        ).getByText('2,440,000원'),
      ).toBeTruthy()
    })
  })
})
