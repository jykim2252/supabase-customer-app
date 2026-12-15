import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchProducts } from '../services/productService'
import {
  formatCurrencyKRW,
  formatCurrentTimeKR,
  formatDateTimeKST,
  formatNumberWithUnit,
  formatTextOrFallback,
} from '../utils/formatters'
import {
  parseFilterNumberInput,
  parseNonNegativeFinitePrice,
  parseNonNegativeSafeInteger,
} from '../utils/tableQueryUtils'
import { useTableQuery } from '../hooks/useTableQuery'
import TableQueryBar from './common/TableQueryBar'

const PRODUCT_INITIAL_FILTERS = Object.freeze({
  minPrice: '',
  maxPrice: '',
  stockStatus: 'all',
})

const PRODUCT_DEFAULT_SORT = Object.freeze({
  key: 'id',
  direction: 'asc',
})

const PRICE_FILTER_OPTIONS = Object.freeze({
  allowNegative: false,
  allowDecimal: true,
  maxSafeOnly: false,
})

const PRODUCT_SORT_CONFIG = Object.freeze({
  product_name: Object.freeze({ type: 'text' }),
  price: Object.freeze({
    type: 'number',
    getValue: (product) => parseNonNegativeFinitePrice(product?.price),
  }),
  stock: Object.freeze({
    type: 'number',
    getValue: (product) => parseNonNegativeSafeInteger(product?.stock),
  }),
})

const PRODUCT_SORT_OPTIONS = Object.freeze([
  Object.freeze({ value: 'id', label: '기본 ID순' }),
  Object.freeze({ value: 'product_name', label: '상품명' }),
  Object.freeze({ value: 'price', label: '가격' }),
  Object.freeze({ value: 'stock', label: '재고 수량' }),
])

const PRODUCT_STOCK_OPTIONS = Object.freeze([
  Object.freeze({ value: 'all', label: '전체 재고' }),
  Object.freeze({ value: 'in_stock', label: '재고 있음 (1개 이상)' }),
  Object.freeze({ value: 'low_stock', label: '재고 부족 (1~5개)' }),
  Object.freeze({ value: 'out_of_stock', label: '품절 (0개)' }),
  Object.freeze({ value: 'unknown', label: '미확인 (재고 누락)' }),
])

/**
 * 상품 가격 범위 입력값을 검증해 UI-CL-03 계약에 맞는 오류 메시지 맵을 반환한다.
 *
 * @param {Record<string, string>} filters 현재 상품 필터 상태
 * @returns {Record<string, string>} 필드별·범위별 오류 메시지 객체
 */
function validateProductFilters(filters) {
  const errors = {}
  const minParsed = parseFilterNumberInput(
    filters.minPrice,
    PRICE_FILTER_OPTIONS,
  )
  const maxParsed = parseFilterNumberInput(
    filters.maxPrice,
    PRICE_FILTER_OPTIONS,
  )

  if (minParsed.status === 'invalid') {
    errors.minPrice =
      minParsed.errorCode === 'NEGATIVE_NOT_ALLOWED'
        ? '최소 가격은 0 이상이어야 합니다.'
        : '최소 가격은 0 이상의 숫자여야 합니다.'
  }

  if (maxParsed.status === 'invalid') {
    errors.maxPrice =
      maxParsed.errorCode === 'NEGATIVE_NOT_ALLOWED'
        ? '최대 가격은 0 이상이어야 합니다.'
        : '최대 가격은 0 이상의 숫자여야 합니다.'
  }

  if (
    minParsed.status === 'valid' &&
    maxParsed.status === 'valid' &&
    minParsed.value > maxParsed.value
  ) {
    errors.priceRange = '최소 가격은 최대 가격보다 클 수 없습니다.'
  }

  return errors
}

/**
 * 상품 가격 범위 및 재고 상태 필터 조건에 따른 순수 필터 Predicate 배열을 생성한다.
 *
 * @param {Record<string, string>} filters 현재 상품 필터 상태
 * @returns {Array<(product: object) => boolean>} 필터 함수 목록
 */
function buildProductPredicates(filters) {
  const predicates = []
  const minParsed = parseFilterNumberInput(
    filters.minPrice,
    PRICE_FILTER_OPTIONS,
  )
  const maxParsed = parseFilterNumberInput(
    filters.maxPrice,
    PRICE_FILTER_OPTIONS,
  )

  if (minParsed.status === 'valid') {
    const minValue = minParsed.value
    predicates.push((product) => {
      const parsedPrice = parseNonNegativeFinitePrice(product?.price)
      return parsedPrice !== null && parsedPrice >= minValue
    })
  }

  if (maxParsed.status === 'valid') {
    const maxValue = maxParsed.value
    predicates.push((product) => {
      const parsedPrice = parseNonNegativeFinitePrice(product?.price)
      return parsedPrice !== null && parsedPrice <= maxValue
    })
  }

  if (filters.stockStatus && filters.stockStatus !== 'all') {
    const targetStockStatus = filters.stockStatus
    predicates.push((product) => {
      const parsedStock = parseNonNegativeSafeInteger(product?.stock)
      switch (targetStockStatus) {
        case 'in_stock':
          return parsedStock !== null && parsedStock > 0
        case 'low_stock':
          return parsedStock !== null && parsedStock >= 1 && parsedStock <= 5
        case 'out_of_stock':
          return parsedStock !== null && parsedStock === 0
        case 'unknown':
          return parsedStock === null
        default:
          return true
      }
    })
  }

  return predicates
}

const PRODUCT_QUERY_CONFIG = Object.freeze({
  searchFields: Object.freeze(['product_name']),
  sortConfig: PRODUCT_SORT_CONFIG,
  validateFilters: validateProductFilters,
  buildPredicates: buildProductPredicates,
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
 * 상품 상세 조회(products_practice) 컴포넌트
 *
 * @param {{
 *   sessionVersion: number,
 *   getCurrentSessionVersion: () => number,
 *   disabled?: boolean
 * }} props 컴포넌트 속성
 */
function ProductList({
  sessionVersion,
  getCurrentSessionVersion,
  disabled = false,
}) {
  const [products, setProducts] = useState([])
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
   * 실제 Supabase API를 호출해 상품 상세 목록을 조회한다.
   */
  const handleFetchProducts = async () => {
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

    const result = await fetchProducts()

    // 언마운트되었거나 세션 또는 요청 순번이 변경된 경우 응답을 반영하지 않음
    if (
      !isMountedRef.current ||
      requestIdRef.current !== requestId ||
      getCurrentSessionVersion() !== capturedSessionVersion
    ) {
      return
    }

    if (result.error) {
      setProducts([])
      setErrorInfo(result.error)
      setHasFetched(true)
      setLastFetchedAt(formatCurrentTimeKR())
      setIsLoading(false)
      return
    }

    setProducts(result.data)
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
        : products.length === 0
          ? 'empty'
          : 'success'
  const statusMeta = QUERY_STATUS_META[queryStatus]

  const isRefreshLoading = isLoading && hasFetched && products.length > 0
  const showQueryBar = queryStatus === 'success' || isRefreshLoading
  const isQueryBlocked = disabled || isLoading || queryStatus !== 'success'
  const isQueryBarDisabled = disabled || isRefreshLoading

  const isBlockedNow = useCallback(
    () => getCurrentSessionVersion() !== sessionVersion,
    [getCurrentSessionVersion, sessionVersion],
  )

  const tableQuery = useTableQuery({
    rows: products,
    initialFilters: PRODUCT_INITIAL_FILTERS,
    defaultSort: PRODUCT_DEFAULT_SORT,
    queryConfig: PRODUCT_QUERY_CONFIG,
    isBlocked: isQueryBlocked,
    isBlockedNow,
  })

  const minPriceError = tableQuery.validationErrors.minPrice ?? ''
  const maxPriceError = tableQuery.validationErrors.maxPrice ?? ''
  const priceRangeError =
    typeof tableQuery.validationErrors.priceRange === 'string' &&
    tableQuery.validationErrors.priceRange.trim() !== ''
      ? tableQuery.validationErrors.priceRange
      : ''
  const priceRangeErrorId = priceRangeError
    ? 'product-search-input-error-priceRange'
    : ''
  const minPriceDescribedBy =
    Array.from(
      new Set(
        [
          minPriceError ? 'product-min-price-error' : '',
          priceRangeErrorId,
        ].filter(Boolean),
      ),
    ).join(' ') || undefined
  const maxPriceDescribedBy =
    Array.from(
      new Set(
        [
          maxPriceError ? 'product-max-price-error' : '',
          priceRangeErrorId,
        ].filter(Boolean),
      ),
    ).join(' ') || undefined

  return (
    <div className="detail-panel">
      <div className="detail-toolbar">
        <div className="panel-title-group">
          <div className="detail-title-row">
            <h3 className="panel-title">상품 상세 조회</h3>
            <span className="status-badge status-badge--neutral">
              <code>products_practice</code>
            </span>
          </div>
          <p className="panel-description">
            상품 테이블의 실제 레코드를 조회하며 가격을 한국 원화 형식으로
            표시합니다.
          </p>
        </div>

        <div className="detail-actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={handleFetchProducts}
            disabled={isLoading || disabled}
          >
            {isLoading ? '조회 중...' : '데이터 조회'}
          </button>
          <button
            type="button"
            className="btn btn--secondary"
            onClick={handleFetchProducts}
            disabled={isLoading || disabled || !hasFetched}
          >
            데이터 새로고침
          </button>
        </div>
      </div>

      <div className="api-meta-bar" aria-live="polite">
        <span className="api-meta-status">
          조회 상태:{' '}
          <span className={statusMeta.badgeClass}>{statusMeta.label}</span>
        </span>
        <span>
          조회 건수:{' '}
          <strong>
            {queryStatus === 'success' || queryStatus === 'empty'
              ? `${products.length}건`
              : '-'}
          </strong>
        </span>
        <span>
          최근 조회 시각: <strong>{lastFetchedAt ?? '-'}</strong>
        </span>
      </div>

      {errorInfo && (
        <div
          className="feedback-banner feedback-banner--error"
          role="alert"
          aria-live="assertive"
        >
          <div className="feedback-banner__header">
            <span className="status-badge status-badge--error">조회 실패</span>
            <span className="feedback-banner__title">
              상품 데이터를 불러오지 못했습니다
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
          ariaLabel="상품 검색 및 정렬 조건"
          searchInputId="product-search-input"
          searchLabel="상품명 검색"
          searchPlaceholder="상품명 검색"
          keyword={tableQuery.keyword}
          onKeywordChange={tableQuery.setKeyword}
          sortKeyId="product-sort-key"
          sortDirectionId="product-sort-dir"
          sortKey={tableQuery.sortKey}
          sortDirection={tableQuery.sortDirection}
          sortOptions={PRODUCT_SORT_OPTIONS}
          onSortChange={tableQuery.setSort}
          totalCount={tableQuery.totalCount}
          filteredCount={tableQuery.filteredCount}
          hasActiveQuery={tableQuery.hasActiveQuery}
          onReset={tableQuery.resetQuery}
          disabled={isQueryBarDisabled}
          validationErrors={tableQuery.validationErrors}
        >
          <div className="query-field">
            <label className="query-field__label" htmlFor="product-min-price">
              최소 가격(원)
            </label>
            <input
              id="product-min-price"
              className="query-input"
              type="text"
              inputMode="decimal"
              value={tableQuery.filters.minPrice ?? ''}
              placeholder="예: 0"
              onChange={(event) =>
                tableQuery.setFilter('minPrice', event.target.value)
              }
              disabled={isQueryBarDisabled}
              aria-invalid={
                minPriceError || priceRangeError ? 'true' : undefined
              }
              aria-describedby={minPriceDescribedBy}
            />
            {minPriceError && (
              <span id="product-min-price-error" className="query-field__error">
                {minPriceError}
              </span>
            )}
          </div>

          <div className="query-field">
            <label className="query-field__label" htmlFor="product-max-price">
              최대 가격(원)
            </label>
            <input
              id="product-max-price"
              className="query-input"
              type="text"
              inputMode="decimal"
              value={tableQuery.filters.maxPrice ?? ''}
              placeholder="예: 100000"
              onChange={(event) =>
                tableQuery.setFilter('maxPrice', event.target.value)
              }
              disabled={isQueryBarDisabled}
              aria-invalid={
                maxPriceError || priceRangeError ? 'true' : undefined
              }
              aria-describedby={maxPriceDescribedBy}
            />
            {maxPriceError && (
              <span id="product-max-price-error" className="query-field__error">
                {maxPriceError}
              </span>
            )}
          </div>

          <div className="query-field">
            <label
              className="query-field__label"
              htmlFor="product-stock-filter"
            >
              재고 상태
            </label>
            <select
              id="product-stock-filter"
              className="query-select"
              value={tableQuery.filters.stockStatus ?? 'all'}
              onChange={(event) =>
                tableQuery.setFilter('stockStatus', event.target.value)
              }
              disabled={isQueryBarDisabled}
            >
              {PRODUCT_STOCK_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </TableQueryBar>
      )}

      {queryStatus === 'loading' ? (
        <div className="empty-result-box" role="status" aria-live="polite">
          <strong>상품 상세 데이터를 조회하고 있습니다...</strong>
          <span>Supabase API 응답이 도착하면 테이블에 표시됩니다.</span>
        </div>
      ) : queryStatus === 'idle' ? (
        <div className="empty-result-box">
          <strong>아직 상품 데이터를 조회하지 않았습니다.</strong>
          <span>
            상단의 &quot;데이터 조회&quot; 버튼을 눌러 현재 세션으로 실제 상품
            목록을 불러오세요.
          </span>
        </div>
      ) : queryStatus === 'empty' ? (
        <div className="empty-result-box" role="status" aria-live="polite">
          <strong>조회된 상품 데이터가 없습니다. (0건)</strong>
          <span>
            현재 로그인 계정의 RLS 정책 또는 테이블 데이터 상태에 따라 조회
            가능한 상품 레코드가 0건입니다.
          </span>
        </div>
      ) : queryStatus === 'success' ? (
        tableQuery.hasValidationError ? (
          <div className="empty-result-box empty-result-box--filtered">
            <strong>입력한 필터 조건을 확인해 주세요.</strong>
            <span>
              가격 범위 입력 오류를 수정하거나 조건을 초기화해 주세요.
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
            <strong>검색 및 필터 조건에 맞는 상품 데이터가 없습니다.</strong>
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
                  <th scope="col">상품 ID</th>
                  <th scope="col">상품명</th>
                  <th scope="col" className="col-numeric">
                    가격
                  </th>
                  <th scope="col" className="col-numeric">
                    재고 수량
                  </th>
                  <th scope="col">등록 일시</th>
                </tr>
              </thead>
              <tbody>
                {tableQuery.visibleRows.map((product) => (
                  <tr key={String(product.id)}>
                    <td className="mono-value">
                      {formatTextOrFallback(product.id)}
                    </td>
                    <td>
                      <strong>
                        {formatTextOrFallback(product.product_name)}
                      </strong>
                    </td>
                    <td className="col-numeric amount-value">
                      {formatCurrencyKRW(product.price, '미확인')}
                    </td>
                    <td className="col-numeric">
                      {formatNumberWithUnit(product.stock, '개')}
                    </td>
                    <td className="mono-value">
                      {formatDateTimeKST(product.created_at)}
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

export default ProductList
