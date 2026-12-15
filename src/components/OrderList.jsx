import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchOrders, summarizeOrders } from '../services/orderService'
import {
  formatCurrencyKRW,
  formatCurrentTimeKR,
  formatDateTimeKST,
  formatNumberWithUnit,
  formatTextOrFallback,
} from '../utils/formatters'
import {
  extractDistinctSortedOptions,
  normalizeOptionValue,
  parsePositiveSafeInteger,
  parseStrictIsoDateKey,
  toKstDateKey,
} from '../utils/tableQueryUtils'
import { useTableQuery } from '../hooks/useTableQuery'
import TableQueryBar from './common/TableQueryBar'

const ORDER_INITIAL_FILTERS = Object.freeze({
  productName: '',
  startDate: '',
  endDate: '',
})

const ORDER_DEFAULT_SORT = Object.freeze({
  key: 'id',
  direction: 'asc',
})

// V4-ORD-03A / DCR-13C2-02: 승인된 3종(id, orderedAt, quantity)만 허용하며
// 유보된 calculatedAmount(주문 금액) 정렬 키는 등록하지 않는다.
const ORDER_SORT_CONFIG = Object.freeze({
  orderedAt: Object.freeze({ type: 'date' }),
  quantity: Object.freeze({
    type: 'number',
    getValue: (order) => parsePositiveSafeInteger(order?.quantity),
  }),
})

const ORDER_SORT_OPTIONS = Object.freeze([
  Object.freeze({ value: 'id', label: '기본 ID순' }),
  Object.freeze({ value: 'orderedAt', label: '주문 일시' }),
  Object.freeze({ value: 'quantity', label: '주문 수량' }),
])

/**
 * 주문 시작일·종료일(YYYY-MM-DD, KST 기준) 입력의 형식·실존 달력·역전 여부를 검증한다.
 *
 * @param {Record<string, string>} filters 현재 필터 상태
 * @returns {Record<string, string>} 필드별 오류 메시지 맵
 */
function validateOrderFilters(filters) {
  const errors = {}
  const startRaw = filters?.startDate ?? ''
  const endRaw = filters?.endDate ?? ''

  const startParsed = parseStrictIsoDateKey(startRaw)
  const endParsed = parseStrictIsoDateKey(endRaw)

  if (!startParsed.valid && startParsed.reason !== 'EMPTY') {
    errors.startDate =
      startParsed.reason === 'INVALID_FORMAT'
        ? '주문 시작일은 YYYY-MM-DD 형식으로 입력해 주세요.'
        : '주문 시작일에 존재하지 않는 날짜가 입력되었습니다.'
  }

  if (!endParsed.valid && endParsed.reason !== 'EMPTY') {
    errors.endDate =
      endParsed.reason === 'INVALID_FORMAT'
        ? '주문 종료일은 YYYY-MM-DD 형식으로 입력해 주세요.'
        : '주문 종료일에 존재하지 않는 날짜가 입력되었습니다.'
  }

  if (
    startParsed.valid &&
    endParsed.valid &&
    startParsed.normalized > endParsed.normalized
  ) {
    errors.dateRange = '주문 시작일은 종료일보다 늦을 수 없습니다.'
  }

  return errors
}

/**
 * 주문 상품명 및 KST 날짜 범위 필터 조건에 따른 순수 필터 Predicate 배열을 생성한다.
 *
 * @param {Record<string, string>} filters 현재 필터 상태
 * @returns {Array<(order: object) => boolean>} 필터 함수 목록
 */
function buildOrderPredicates(filters) {
  const predicates = []

  if (filters?.productName) {
    const targetProduct = filters.productName
    predicates.push(
      (order) => normalizeOptionValue(order?.productName) === targetProduct,
    )
  }

  const startParsed = parseStrictIsoDateKey(filters?.startDate ?? '')
  const endParsed = parseStrictIsoDateKey(filters?.endDate ?? '')

  if (startParsed.valid || endParsed.valid) {
    predicates.push((order) => {
      const kstDate = toKstDateKey(order?.orderedAt)
      if (!kstDate) {
        return false
      }
      if (startParsed.valid && kstDate < startParsed.normalized) {
        return false
      }
      if (endParsed.valid && kstDate > endParsed.normalized) {
        return false
      }
      return true
    })
  }

  return predicates
}

const ORDER_QUERY_CONFIG = Object.freeze({
  searchFields: Object.freeze(['customerName', 'productName']),
  sortConfig: ORDER_SORT_CONFIG,
  validateFilters: validateOrderFilters,
  buildPredicates: buildOrderPredicates,
})

const QUERY_STATUS_META = {
  idle: {
    label: '최초 조회 전',
    badgeClass: 'status-badge status-badge--neutral',
  },
  loading: {
    label: '데이터 조회 중',
    badgeClass: 'status-badge status-badge--info',
  },
  success: {
    label: '데이터 조회 성공',
    badgeClass: 'status-badge status-badge--success',
  },
  empty: {
    label: '조회 결과 없음',
    badgeClass: 'status-badge status-badge--info',
  },
  error: {
    label: 'API 조회 실패',
    badgeClass: 'status-badge status-badge--error',
  },
}

/**
 * 주문 상세 조회(orders_practice + 고객/상품 관계형 조회) 컴포넌트
 *
 * @param {{
 *   sessionVersion: number,
 *   getCurrentSessionVersion: () => number,
 *   disabled?: boolean
 * }} props 컴포넌트 속성
 */
function OrderList({
  sessionVersion,
  getCurrentSessionVersion,
  disabled = false,
}) {
  const [orders, setOrders] = useState([])
  const [isLoading, setIsLoading] = useState(false)
  const [hasFetched, setHasFetched] = useState(false)
  const [errorInfo, setErrorInfo] = useState(null)
  const [lastFetchedAt, setLastFetchedAt] = useState(null)

  const isMountedRef = useRef(true)
  const requestIdRef = useRef(0)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      requestIdRef.current += 1
    }
  }, [])

  /**
   * 실제 Supabase 관계형 API를 호출해 주문·고객·상품 상세 목록을 조회한다.
   */
  const handleFetchOrders = async () => {
    if (isLoading || disabled) {
      return
    }

    const capturedSessionVersion = getCurrentSessionVersion()
    if (capturedSessionVersion !== sessionVersion) {
      return
    }

    const requestId = requestIdRef.current + 1
    requestIdRef.current = requestId

    setIsLoading(true)
    setErrorInfo(null)

    const result = await fetchOrders()

    // 언마운트되었거나 세션 또는 요청 순번이 변경된 경우 응답을 반영하지 않음
    if (
      !isMountedRef.current ||
      requestIdRef.current !== requestId ||
      getCurrentSessionVersion() !== capturedSessionVersion
    ) {
      return
    }

    if (result.error) {
      setOrders([])
      setErrorInfo(result.error)
      setHasFetched(true)
      setLastFetchedAt(formatCurrentTimeKR())
      setIsLoading(false)
      return
    }

    setOrders(result.data)
    setErrorInfo(null)
    setHasFetched(true)
    setLastFetchedAt(formatCurrentTimeKR())
    setIsLoading(false)
  }

  const queryStatus = isLoading
    ? 'loading'
    : errorInfo
      ? 'error'
      : !hasFetched
        ? 'idle'
        : orders.length === 0
          ? 'empty'
          : 'success'
  const statusMeta = QUERY_STATUS_META[queryStatus]
  const orderSummary = useMemo(
    () => (queryStatus === 'success' ? summarizeOrders(orders) : null),
    [orders, queryStatus],
  )

  const isRefreshLoading = isLoading && hasFetched && orders.length > 0
  const showQueryBar = queryStatus === 'success' || isRefreshLoading
  const isQueryBlocked = disabled || isLoading || queryStatus !== 'success'
  const isQueryBarDisabled = disabled || isRefreshLoading

  const isBlockedNow = useCallback(
    () => getCurrentSessionVersion() !== sessionVersion,
    [getCurrentSessionVersion, sessionVersion],
  )

  const tableQuery = useTableQuery({
    rows: orders,
    initialFilters: ORDER_INITIAL_FILTERS,
    defaultSort: ORDER_DEFAULT_SORT,
    queryConfig: ORDER_QUERY_CONFIG,
    isBlocked: isQueryBlocked,
    isBlockedNow,
  })

  const productOptions = useMemo(
    () => extractDistinctSortedOptions(orders, 'productName'),
    [orders],
  )
  const selectedProduct = tableQuery.filters.productName ?? ''
  const isSelectedProductMissing =
    selectedProduct !== '' && !productOptions.includes(selectedProduct)

  const startDateError = tableQuery.validationErrors.startDate ?? ''
  const endDateError = tableQuery.validationErrors.endDate ?? ''
  const dateRangeError =
    typeof tableQuery.validationErrors.dateRange === 'string' &&
    tableQuery.validationErrors.dateRange.trim() !== ''
      ? tableQuery.validationErrors.dateRange
      : ''
  const dateRangeErrorId = dateRangeError
    ? 'order-search-input-error-dateRange'
    : ''
  const startDateDescribedBy = Array.from(
    new Set(
      [
        'order-date-hint',
        startDateError ? 'order-start-date-error' : '',
        dateRangeErrorId,
      ].filter(Boolean),
    ),
  ).join(' ')
  const endDateDescribedBy = Array.from(
    new Set(
      [
        'order-date-hint',
        endDateError ? 'order-end-date-error' : '',
        dateRangeErrorId,
      ].filter(Boolean),
    ),
  ).join(' ')

  return (
    <div className="detail-panel">
      <div className="detail-toolbar">
        <div className="panel-title-group">
          <div className="detail-title-row">
            <h3 className="panel-title">주문 상세 조회</h3>
            <span className="status-badge status-badge--neutral">
              <code>orders_practice</code>
            </span>
          </div>
          <p className="panel-description">
            주문 테이블과 외래키로 연결된 고객·상품 정보를 Supabase 관계형
            조회로 함께 불러옵니다.
          </p>
        </div>

        <div className="detail-actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={handleFetchOrders}
            disabled={isLoading || disabled}
          >
            {isLoading ? '조회 중...' : '데이터 조회'}
          </button>
          <button
            type="button"
            className="btn btn--secondary"
            onClick={handleFetchOrders}
            disabled={isLoading || disabled || !hasFetched}
          >
            데이터 새로고침
          </button>
        </div>
      </div>

      <p className="criteria-note">
        <strong>주문 금액 산출 안내:</strong> 표에 표시되는 주문 금액은 현재
        등록된 상품 가격(<code>products_practice.price</code>)에 주문 수량을
        곱해 계산한 참고 값이며, 실제 주문 당시의 확정 가격이 아닙니다. 연관
        레코드가 없거나 접근 제한으로 가격을 확인할 수 없는 경우{' '}
        <strong>미확인</strong>으로 표시됩니다.
      </p>

      <div className="api-meta-bar" aria-live="polite">
        <span className="api-meta-status">
          조회 상태:{' '}
          <span className={statusMeta.badgeClass}>{statusMeta.label}</span>
        </span>
        <span>
          조회 건수:{' '}
          <strong>
            {queryStatus === 'success' || queryStatus === 'empty'
              ? `${orders.length}건`
              : '-'}
          </strong>
        </span>
        <span>
          최근 조회 시각: <strong>{lastFetchedAt ?? '-'}</strong>
        </span>
      </div>

      {orderSummary && (
        <div
          className="order-summary-section"
          aria-label="주문 금액 및 수량 집계 정보"
        >
          <div className="order-summary-grid">
            <div className="order-summary-card">
              <span className="summary-label">전체 주문 건수</span>
              <strong className="order-summary-value">
                {formatNumberWithUnit(orderSummary.totalOrderCount, '건')}
              </strong>
              <span className="order-summary-hint">
                실제 Supabase API 조회 결과 기준
              </span>
            </div>

            <div className="order-summary-card">
              <span className="summary-label">전체 주문 수량</span>
              <strong className="order-summary-value">
                {orderSummary.totalQuantity !== null
                  ? formatNumberWithUnit(orderSummary.totalQuantity, '개')
                  : '미확인'}
              </strong>
              <span className="order-summary-hint">
                {orderSummary.isQuantityIncomplete
                  ? `수량 미확인 ${orderSummary.missingQuantityCount}건 제외 (불완전 합계)`
                  : '전체 주문 수량 합계'}
              </span>
            </div>

            <div
              className={
                orderSummary.isAmountIncomplete
                  ? 'order-summary-card order-summary-card--warning'
                  : 'order-summary-card order-summary-card--highlight'
              }
            >
              <div className="order-summary-card__head">
                <span className="summary-label">
                  총 주문 금액 (현재 상품 가격 기준)
                </span>
                {orderSummary.isAmountIncomplete && (
                  <span className="status-badge status-badge--warning">
                    불완전한 합계
                  </span>
                )}
              </div>
              <strong className="order-summary-value">
                {orderSummary.totalAmount !== null
                  ? formatCurrencyKRW(orderSummary.totalAmount, '미확인')
                  : '미확인'}
              </strong>
              <span className="order-summary-hint">
                {orderSummary.isAmountIncomplete
                  ? orderSummary.calculatedAmountCount > 0
                    ? `전체 ${orderSummary.totalOrderCount}건 중 ${orderSummary.missingAmountCount}건 금액 미확인 · ${orderSummary.calculatedAmountCount}건 기준 불완전 합계`
                    : `전체 ${orderSummary.totalOrderCount}건 모두 단가/수량 미확인으로 합계 산출 불가`
                  : '현재 상품 가격 × 주문 수량 참고 합계 (주문 당시 확정 가격 아님)'}
              </span>
            </div>
          </div>

          {orderSummary.isAmountIncomplete && (
            <div
              className="feedback-banner feedback-banner--warning"
              role="status"
              aria-live="polite"
            >
              <div className="feedback-banner__header">
                <span className="status-badge status-badge--warning">
                  불완전한 합계 주의
                </span>
                <span className="feedback-banner__title">
                  일부 주문의 금액을 계산할 수 없어 총 주문 금액이 불완전합니다
                </span>
              </div>
              <p className="feedback-banner__message">
                전체 {orderSummary.totalOrderCount}건 중{' '}
                {orderSummary.missingAmountCount}건은 연관 상품 데이터가 없거나
                접근 제한으로 반환되지 않아 금액이 미확인 처리되었습니다.
              </p>
            </div>
          )}

          <p className="order-summary-scope-note">
            전체 조회 결과 기준 (검색·필터 조건과 무관)
          </p>
        </div>
      )}

      {errorInfo && (
        <div
          className="feedback-banner feedback-banner--error"
          role="alert"
          aria-live="assertive"
        >
          <div className="feedback-banner__header">
            <span className="status-badge status-badge--error">조회 실패</span>
            <span className="feedback-banner__title">
              주문 데이터를 불러오지 못했습니다
            </span>
          </div>
          <p className="feedback-banner__message">{errorInfo.message}</p>
          {(errorInfo.status !== null || errorInfo.code) && (
            <p className="feedback-banner__meta">
              {errorInfo.status !== null && `HTTP ${errorInfo.status}`}
              {errorInfo.status !== null && errorInfo.code && ' · '}
              {errorInfo.code && `오류 코드: ${errorInfo.code}`}
            </p>
          )}
        </div>
      )}

      {showQueryBar && (
        <TableQueryBar
          ariaLabel="주문 검색 및 정렬 조건"
          searchInputId="order-search-input"
          searchLabel="주문 검색"
          searchPlaceholder="고객명 또는 상품명 검색"
          keyword={tableQuery.keyword}
          onKeywordChange={tableQuery.setKeyword}
          sortKeyId="order-sort-key"
          sortDirectionId="order-sort-dir"
          sortKey={tableQuery.sortKey}
          sortDirection={tableQuery.sortDirection}
          sortOptions={ORDER_SORT_OPTIONS}
          onSortChange={tableQuery.setSort}
          totalCount={tableQuery.totalCount}
          filteredCount={tableQuery.filteredCount}
          hasActiveQuery={tableQuery.hasActiveQuery}
          onReset={tableQuery.resetQuery}
          disabled={isQueryBarDisabled}
          validationErrors={tableQuery.validationErrors}
        >
          <div className="query-field">
            <label
              className="query-field__label"
              htmlFor="order-product-filter"
            >
              상품 필터
            </label>
            <select
              id="order-product-filter"
              className="query-select"
              value={selectedProduct}
              onChange={(event) =>
                tableQuery.setFilter('productName', event.target.value)
              }
              disabled={isQueryBarDisabled}
            >
              <option value="">전체 상품</option>
              {isSelectedProductMissing && (
                <option value={selectedProduct}>
                  {`${selectedProduct} (현재 데이터에 없음)`}
                </option>
              )}
              {productOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>

          <div className="query-field">
            <label className="query-field__label" htmlFor="order-start-date">
              주문 시작일
            </label>
            <input
              id="order-start-date"
              className="query-input"
              type="text"
              inputMode="numeric"
              value={tableQuery.filters.startDate ?? ''}
              placeholder="YYYY-MM-DD"
              maxLength={10}
              autoComplete="off"
              onChange={(event) =>
                tableQuery.setFilter('startDate', event.target.value)
              }
              disabled={isQueryBarDisabled}
              aria-invalid={
                startDateError || dateRangeError ? 'true' : undefined
              }
              aria-describedby={startDateDescribedBy}
            />
            {startDateError && (
              <span id="order-start-date-error" className="query-field__error">
                {startDateError}
              </span>
            )}
          </div>

          <div className="query-field">
            <label className="query-field__label" htmlFor="order-end-date">
              주문 종료일
            </label>
            <input
              id="order-end-date"
              className="query-input"
              type="text"
              inputMode="numeric"
              value={tableQuery.filters.endDate ?? ''}
              placeholder="YYYY-MM-DD"
              maxLength={10}
              autoComplete="off"
              onChange={(event) =>
                tableQuery.setFilter('endDate', event.target.value)
              }
              disabled={isQueryBarDisabled}
              aria-invalid={endDateError || dateRangeError ? 'true' : undefined}
              aria-describedby={endDateDescribedBy}
            />
            {endDateError && (
              <span id="order-end-date-error" className="query-field__error">
                {endDateError}
              </span>
            )}
            <span id="order-date-hint" className="query-field__hint">
              형식: YYYY-MM-DD (한국 표준시 KST 기준)
            </span>
          </div>
        </TableQueryBar>
      )}

      {queryStatus === 'loading' ? (
        <div className="empty-result-box" role="status" aria-live="polite">
          <strong>주문 및 연관 고객·상품 데이터를 조회하고 있습니다...</strong>
          <span>Supabase API 응답이 도착하면 테이블에 표시됩니다.</span>
        </div>
      ) : queryStatus === 'idle' ? (
        <div className="empty-result-box">
          <strong>아직 주문 데이터를 조회하지 않았습니다.</strong>
          <span>
            상단의 &quot;데이터 조회&quot; 버튼을 눌러 현재 세션으로 실제 주문
            내역을 불러오세요.
          </span>
        </div>
      ) : queryStatus === 'empty' ? (
        <div className="empty-result-box" role="status" aria-live="polite">
          <strong>조회된 주문 데이터가 없습니다. (0건)</strong>
          <span>
            현재 로그인 계정의 RLS 정책 또는 테이블 데이터 상태에 따라 조회
            가능한 주문 레코드가 0건입니다.
          </span>
        </div>
      ) : queryStatus === 'success' ? (
        tableQuery.hasValidationError ? (
          <div className="empty-result-box empty-result-box--filtered">
            <strong>입력한 필터 조건을 확인해 주세요.</strong>
            <span>
              날짜 범위 입력 오류를 수정하거나 조건을 초기화해 주세요.
            </span>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={tableQuery.resetQuery}
              disabled={isQueryBarDisabled}
            >
              검색 조건 초기화
            </button>
          </div>
        ) : tableQuery.isFilterEmpty ? (
          <div className="empty-result-box empty-result-box--filtered">
            <strong>검색 및 필터 조건에 맞는 주문 데이터가 없습니다.</strong>
            <span>
              다른 검색어나 필터 조건을 선택하거나 조건을 초기화해 주세요.
            </span>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={tableQuery.resetQuery}
              disabled={isQueryBarDisabled}
            >
              검색 조건 초기화
            </button>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">주문 ID</th>
                  <th scope="col">고객명</th>
                  <th scope="col">상품명</th>
                  <th scope="col" className="col-numeric">
                    상품 단가 (현재가)
                  </th>
                  <th scope="col" className="col-numeric">
                    주문 수량
                  </th>
                  <th scope="col" className="col-numeric">
                    주문 금액 (현재가 기준)
                  </th>
                  <th scope="col">주문 일시</th>
                </tr>
              </thead>
              <tbody>
                {tableQuery.visibleRows.map((order) => (
                  <tr key={String(order.id)}>
                    <td className="mono-value">
                      {formatTextOrFallback(order.id)}
                    </td>
                    <td>
                      {order.customerName ? (
                        <strong>{order.customerName}</strong>
                      ) : (
                        <span className="muted-value">미확인</span>
                      )}
                    </td>
                    <td>
                      {order.productName ? (
                        order.productName
                      ) : (
                        <span className="muted-value">미확인</span>
                      )}
                    </td>
                    <td className="col-numeric amount-value">
                      {order.unitPrice !== null ? (
                        formatCurrencyKRW(order.unitPrice, '미확인')
                      ) : (
                        <span className="muted-value">미확인</span>
                      )}
                    </td>
                    <td className="col-numeric">
                      {formatNumberWithUnit(order.quantity, '개', '미확인')}
                    </td>
                    <td className="col-numeric amount-value">
                      {order.calculatedAmount !== null ? (
                        formatCurrencyKRW(order.calculatedAmount, '미확인')
                      ) : (
                        <span className="muted-value">미확인</span>
                      )}
                    </td>
                    <td className="mono-value">
                      {formatDateTimeKST(order.orderedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}
    </div>
  )
}

export default OrderList
