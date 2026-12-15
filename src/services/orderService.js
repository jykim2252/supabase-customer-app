import { supabase } from '../lib/supabaseClient'
import { normalizeQueryError, toFiniteNumber } from '../utils/formatters'

/**
 * PostgREST 관계형 응답에서 단일 연관 레코드를 안전하게 추출한다.
 * 연관 레코드가 없거나(null/undefined) RLS로 반환되지 않아도 오류 없이 null을 반환한다.
 *
 * @param {unknown} relation PostgREST 관계형 필드 값
 * @returns {Record<string, unknown> | null} 단일 연관 객체 또는 null
 */
function extractSingleRelation(relation) {
  if (!relation) {
    return null
  }
  if (Array.isArray(relation)) {
    const first = relation[0]
    return first && typeof first === 'object' ? first : null
  }
  return typeof relation === 'object' ? relation : null
}

/**
 * 주문 레코드와 연관 고객·상품 데이터를 화면 표시용 구조로 안전하게 정규화한다.
 * 주문 금액은 현재 상품 가격과 주문 수량의 곱으로 계산하며, 계산 불가 시 null을 반환한다.
 *
 * @param {Record<string, unknown>} row Supabase orders_practice 응답 행
 * @returns {{
 *   id: string | number,
 *   customerName: string | null,
 *   productName: string | null,
 *   unitPrice: number | null,
 *   quantity: number | null,
 *   calculatedAmount: number | null,
 *   orderedAt: string | null
 * }}
 */
function normalizeOrderRow(row) {
  const customer = extractSingleRelation(row?.customer)
  const product = extractSingleRelation(row?.product)

  const customerName =
    typeof customer?.name === 'string' && customer.name.trim()
      ? customer.name.trim()
      : null
  const productName =
    typeof product?.product_name === 'string' && product.product_name.trim()
      ? product.product_name.trim()
      : null

  const unitPrice = toFiniteNumber(product?.price)
  const quantity = toFiniteNumber(row?.quantity)
  const calculatedAmount =
    unitPrice !== null && quantity !== null ? unitPrice * quantity : null

  return {
    id: row?.id ?? '-',
    customerName,
    productName,
    unitPrice,
    quantity,
    calculatedAmount,
    orderedAt: typeof row?.ordered_at === 'string' ? row.ordered_at : null,
  }
}

/**
 * 정규화된 주문 목록으로부터 전체 주문 건수, 전체 주문 수량, 총 주문 금액을 집계한다.
 * 단가 또는 수량이 누락된 주문이 존재하면 불완전한 합계 여부를 함께 반환한다.
 *
 * @param {Array<{
 *   quantity: number | null,
 *   calculatedAmount: number | null
 * }>} orders 정규화된 주문 배열
 * @returns {{
 *   totalOrderCount: number,
 *   totalQuantity: number | null,
 *   validQuantityCount: number,
 *   missingQuantityCount: number,
 *   isQuantityIncomplete: boolean,
 *   totalAmount: number | null,
 *   calculatedAmountCount: number,
 *   missingAmountCount: number,
 *   isAmountIncomplete: boolean
 * }}
 */
export function summarizeOrders(orders) {
  const safeOrders = Array.isArray(orders) ? orders : []
  let totalQuantity = 0
  let validQuantityCount = 0
  let missingQuantityCount = 0

  let totalAmount = 0
  let calculatedAmountCount = 0
  let missingAmountCount = 0

  for (const order of safeOrders) {
    if (
      typeof order?.quantity === 'number' &&
      Number.isFinite(order.quantity)
    ) {
      totalQuantity += order.quantity
      validQuantityCount += 1
    } else {
      missingQuantityCount += 1
    }

    if (
      typeof order?.calculatedAmount === 'number' &&
      Number.isFinite(order.calculatedAmount)
    ) {
      totalAmount += order.calculatedAmount
      calculatedAmountCount += 1
    } else {
      missingAmountCount += 1
    }
  }

  return {
    totalOrderCount: safeOrders.length,
    totalQuantity: validQuantityCount > 0 ? totalQuantity : null,
    validQuantityCount,
    missingQuantityCount,
    isQuantityIncomplete: missingQuantityCount > 0,
    totalAmount: calculatedAmountCount > 0 ? totalAmount : null,
    calculatedAmountCount,
    missingAmountCount,
    isAmountIncomplete: missingAmountCount > 0,
  }
}

/**
 * orders_practice 테이블과 외래키로 연결된 고객·상품 정보를 관계형으로 조회한다.
 *
 * @returns {Promise<{
 *   data: Array<{
 *     id: string | number,
 *     customerName: string | null,
 *     productName: string | null,
 *     unitPrice: number | null,
 *     quantity: number | null,
 *     calculatedAmount: number | null,
 *     orderedAt: string | null
 *   }>,
 *   error: { message: string, code: string | null, status: number | null } | null,
 *   status: number | null
 * }>}
 */
export async function fetchOrders() {
  try {
    const { data, error, status } = await supabase
      .from('orders_practice')
      .select(
        'id, customer_id, product_id, quantity, ordered_at, customer:customers_practice(name), product:products_practice(product_name, price)',
      )
      .order('id', { ascending: true })

    if (error || (typeof status === 'number' && status >= 400)) {
      return {
        data: [],
        error: normalizeQueryError(error, status),
        status: typeof status === 'number' ? status : null,
      }
    }

    const rows = Array.isArray(data) ? data.map(normalizeOrderRow) : []
    return {
      data: rows,
      error: null,
      status: typeof status === 'number' ? status : 200,
    }
  } catch (err) {
    return {
      data: [],
      error: normalizeQueryError(err, null),
      status: null,
    }
  }
}
