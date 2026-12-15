import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchCustomers } from '../services/customerService'
import {
  formatCurrentTimeKR,
  formatDateTimeKST,
  formatNumberWithUnit,
  formatTextOrFallback,
} from '../utils/formatters'
import {
  extractDistinctSortedOptions,
  normalizeOptionValue,
  parseNonNegativeSafeInteger,
} from '../utils/tableQueryUtils'
import { useTableQuery } from '../hooks/useTableQuery'
import TableQueryBar from './common/TableQueryBar'

const CUSTOMER_INITIAL_FILTERS = Object.freeze({
  city: '',
  ageGroup: 'all',
})

const CUSTOMER_DEFAULT_SORT = Object.freeze({
  key: 'id',
  direction: 'asc',
})

const CUSTOMER_SORT_CONFIG = Object.freeze({
  name: Object.freeze({ type: 'text' }),
  age: Object.freeze({
    type: 'number',
    getValue: (customer) => parseNonNegativeSafeInteger(customer?.age),
  }),
  created_at: Object.freeze({ type: 'date' }),
})

const CUSTOMER_SORT_OPTIONS = Object.freeze([
  Object.freeze({ value: 'id', label: '기본 ID순' }),
  Object.freeze({ value: 'name', label: '고객명' }),
  Object.freeze({ value: 'age', label: '나이' }),
  Object.freeze({ value: 'created_at', label: '등록 일시' }),
])

const CUSTOMER_AGE_OPTIONS = Object.freeze([
  Object.freeze({ value: 'all', label: '전체 연령' }),
  Object.freeze({ value: 'under20', label: '20대 미만 (0~19세)' }),
  Object.freeze({ value: '20s', label: '20대 (20~29세)' }),
  Object.freeze({ value: '30s', label: '30대 (30~39세)' }),
  Object.freeze({ value: '40s', label: '40대 (40~49세)' }),
  Object.freeze({ value: '50plus', label: '50대 이상 (50세~)' }),
  Object.freeze({ value: 'unknown', label: '미확인 (연령 누락)' }),
])

/**
 * 고객 지역·연령대 필터 조건에 따른 순수 필터 Predicate 배열을 생성한다.
 *
 * @param {Record<string, string>} filters 현재 필터 상태
 * @returns {Array<(customer: object) => boolean>} 필터 함수 목록
 */
function buildCustomerPredicates(filters) {
  const predicates = []

  if (filters.city) {
    const targetCity = filters.city
    predicates.push(
      (customer) => normalizeOptionValue(customer?.city) === targetCity,
    )
  }

  if (filters.ageGroup && filters.ageGroup !== 'all') {
    const targetAgeGroup = filters.ageGroup
    predicates.push((customer) => {
      const parsedAge = parseNonNegativeSafeInteger(customer?.age)
      switch (targetAgeGroup) {
        case 'under20':
          return parsedAge !== null && parsedAge <= 19
        case '20s':
          return parsedAge !== null && parsedAge >= 20 && parsedAge <= 29
        case '30s':
          return parsedAge !== null && parsedAge >= 30 && parsedAge <= 39
        case '40s':
          return parsedAge !== null && parsedAge >= 40 && parsedAge <= 49
        case '50plus':
          return parsedAge !== null && parsedAge >= 50
        case 'unknown':
          return parsedAge === null
        default:
          return true
      }
    })
  }

  return predicates
}

const CUSTOMER_QUERY_CONFIG = Object.freeze({
  searchFields: Object.freeze(['name', 'email', 'city']),
  sortConfig: CUSTOMER_SORT_CONFIG,
  buildPredicates: buildCustomerPredicates,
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
 * 고객 상세 조회(customers_practice) 컴포넌트
 *
 * @param {{
 *   sessionVersion: number,
 *   getCurrentSessionVersion: () => number,
 *   disabled?: boolean
 * }} props 컴포넌트 속성
 */
function CustomerList({
  sessionVersion,
  getCurrentSessionVersion,
  disabled = false,
}) {
  const [customers, setCustomers] = useState([])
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
   * 실제 Supabase API를 호출해 고객 상세 목록을 조회한다.
   */
  const handleFetchCustomers = async () => {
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

    const result = await fetchCustomers()

    // 언마운트되었거나 세션 또는 요청 순번이 변경된 경우 응답을 반영하지 않음
    if (
      !isMountedRef.current ||
      requestIdRef.current !== requestId ||
      getCurrentSessionVersion() !== capturedSessionVersion
    ) {
      return
    }

    if (result.error) {
      setCustomers([])
      setErrorInfo(result.error)
      setHasFetched(true)
      setLastFetchedAt(formatCurrentTimeKR())
      setIsLoading(false)
      return
    }

    setCustomers(result.data)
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
        : customers.length === 0
          ? 'empty'
          : 'success'
  const statusMeta = QUERY_STATUS_META[queryStatus]

  const isRefreshLoading = isLoading && hasFetched && customers.length > 0
  const showQueryBar = queryStatus === 'success' || isRefreshLoading
  const isQueryBlocked = disabled || isLoading || queryStatus !== 'success'
  const isQueryBarDisabled = disabled || isRefreshLoading

  const isBlockedNow = useCallback(
    () => getCurrentSessionVersion() !== sessionVersion,
    [getCurrentSessionVersion, sessionVersion],
  )

  const tableQuery = useTableQuery({
    rows: customers,
    initialFilters: CUSTOMER_INITIAL_FILTERS,
    defaultSort: CUSTOMER_DEFAULT_SORT,
    queryConfig: CUSTOMER_QUERY_CONFIG,
    isBlocked: isQueryBlocked,
    isBlockedNow,
  })

  const cityOptions = useMemo(
    () => extractDistinctSortedOptions(customers, 'city'),
    [customers],
  )
  const selectedCity = tableQuery.filters.city ?? ''
  const isMissingSelectedCity =
    selectedCity !== '' && !cityOptions.includes(selectedCity)

  return (
    <div className="detail-panel">
      <div className="detail-toolbar">
        <div className="panel-title-group">
          <div className="detail-title-row">
            <h3 className="panel-title">고객 상세 조회</h3>
            <span className="status-badge status-badge--neutral">
              <code>customers_practice</code>
            </span>
          </div>
          <p className="panel-description">
            고객 테이블의 실제 레코드를 명시적 컬럼으로 조회합니다.
          </p>
        </div>

        <div className="detail-actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={handleFetchCustomers}
            disabled={isLoading || disabled}
          >
            {isLoading ? '조회 중...' : '데이터 조회'}
          </button>
          <button
            type="button"
            className="btn btn--secondary"
            onClick={handleFetchCustomers}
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
              ? `${customers.length}건`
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
              고객 데이터를 불러오지 못했습니다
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
          ariaLabel="고객 검색 및 정렬 조건"
          searchInputId="customer-search-input"
          searchLabel="고객 검색"
          searchPlaceholder="고객명, 이메일, 도시 검색"
          keyword={tableQuery.keyword}
          onKeywordChange={tableQuery.setKeyword}
          sortKeyId="customer-sort-key"
          sortDirectionId="customer-sort-dir"
          sortKey={tableQuery.sortKey}
          sortDirection={tableQuery.sortDirection}
          sortOptions={CUSTOMER_SORT_OPTIONS}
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
              htmlFor="customer-city-filter"
            >
              지역 필터
            </label>
            <select
              id="customer-city-filter"
              className="query-select"
              value={selectedCity}
              onChange={(event) =>
                tableQuery.setFilter('city', event.target.value)
              }
              disabled={isQueryBarDisabled}
            >
              <option value="">전체 지역</option>
              {isMissingSelectedCity && (
                <option value={selectedCity}>
                  {`${selectedCity} (현재 데이터에 없음)`}
                </option>
              )}
              {cityOptions.map((city) => (
                <option key={city} value={city}>
                  {city}
                </option>
              ))}
            </select>
          </div>

          <div className="query-field">
            <label className="query-field__label" htmlFor="customer-age-filter">
              연령 필터
            </label>
            <select
              id="customer-age-filter"
              className="query-select"
              value={tableQuery.filters.ageGroup ?? 'all'}
              onChange={(event) =>
                tableQuery.setFilter('ageGroup', event.target.value)
              }
              disabled={isQueryBarDisabled}
            >
              {CUSTOMER_AGE_OPTIONS.map((option) => (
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
          <strong>고객 상세 데이터를 조회하고 있습니다...</strong>
          <span>Supabase API 응답이 도착하면 테이블에 표시됩니다.</span>
        </div>
      ) : queryStatus === 'idle' ? (
        <div className="empty-result-box">
          <strong>아직 고객 데이터를 조회하지 않았습니다.</strong>
          <span>
            상단의 &quot;데이터 조회&quot; 버튼을 눌러 현재 세션으로 실제 고객
            목록을 불러오세요.
          </span>
        </div>
      ) : queryStatus === 'empty' ? (
        <div className="empty-result-box" role="status" aria-live="polite">
          <strong>조회된 고객 데이터가 없습니다. (0건)</strong>
          <span>
            현재 로그인 계정의 RLS 정책 또는 테이블 데이터 상태에 따라 조회
            가능한 고객 레코드가 0건입니다.
          </span>
        </div>
      ) : queryStatus === 'success' ? (
        tableQuery.isFilterEmpty ? (
          <div className="empty-result-box empty-result-box--filtered">
            <strong>검색 및 필터 조건에 맞는 고객 데이터가 없습니다.</strong>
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
                  <th scope="col">고객 ID</th>
                  <th scope="col">고객명</th>
                  <th scope="col">이메일</th>
                  <th scope="col">도시</th>
                  <th scope="col" className="col-numeric">
                    나이
                  </th>
                  <th scope="col">등록 일시</th>
                </tr>
              </thead>
              <tbody>
                {tableQuery.visibleRows.map((customer) => (
                  <tr key={String(customer.id)}>
                    <td className="mono-value">
                      {formatTextOrFallback(customer.id)}
                    </td>
                    <td>
                      <strong>{formatTextOrFallback(customer.name)}</strong>
                    </td>
                    <td>{formatTextOrFallback(customer.email)}</td>
                    <td>{formatTextOrFallback(customer.city)}</td>
                    <td className="col-numeric">
                      {formatNumberWithUnit(customer.age, '세')}
                    </td>
                    <td className="mono-value">
                      {formatDateTimeKST(customer.created_at)}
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

export default CustomerList
