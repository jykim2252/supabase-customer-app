import { useRef } from 'react'

const EMPTY_ERRORS = Object.freeze({})
const EMPTY_SORT_OPTIONS = Object.freeze([])

/**
 * Data Explorer V4.0 상세 조회 페이지 공통 제어형 검색·정렬·건수·초기화·오류 안내 툴바.
 *
 * - 승인된 UI-CL-01~05 계약(핵심 Props 15개 + 선택 보조 Props 4개)을 준수한다.
 * - 업무 데이터 필터링·정렬 및 외부 I/O(API, Storage, URL, Console)를 직접 수행하지 않는다.
 * - 불필요한 form 제출 동작과 커스텀 Escape 전체 초기화 동작을 추가하지 않는다.
 *
 * @param {{
 *   ariaLabel: string,
 *   searchInputId: string,
 *   searchLabel?: string,
 *   searchPlaceholder?: string,
 *   keyword: string,
 *   onKeywordChange: (nextKeyword: string) => void,
 *   sortKeyId?: string,
 *   sortDirectionId?: string,
 *   sortKey: string,
 *   sortDirection: 'asc' | 'desc',
 *   sortOptions: readonly { value: string, label: string }[],
 *   onSortChange: (nextKey: string, nextDirection: 'asc' | 'desc') => void,
 *   totalCount: number,
 *   filteredCount: number,
 *   hasActiveQuery: boolean,
 *   onReset: () => void,
 *   disabled?: boolean,
 *   validationErrors?: Record<string, string>,
 *   children?: import('react').ReactNode,
 * }} props 컴포넌트 속성
 */
function TableQueryBar({
  ariaLabel,
  searchInputId,
  searchLabel = '검색',
  searchPlaceholder = '검색어를 입력하세요',
  keyword,
  onKeywordChange,
  sortKeyId = `${searchInputId}-sort-key`,
  sortDirectionId = `${searchInputId}-sort-dir`,
  sortKey,
  sortDirection,
  sortOptions = EMPTY_SORT_OPTIONS,
  onSortChange,
  totalCount,
  filteredCount,
  hasActiveQuery,
  onReset,
  disabled = false,
  validationErrors = EMPTY_ERRORS,
  children = null,
}) {
  const searchInputRef = useRef(null)

  const safeSortOptions = Array.isArray(sortOptions)
    ? sortOptions
    : EMPTY_SORT_OPTIONS

  const errorEntries =
    validationErrors && typeof validationErrors === 'object'
      ? Object.entries(validationErrors).filter(
          ([, message]) => typeof message === 'string' && message.trim() !== '',
        )
      : []
  const hasErrors = errorEntries.length > 0

  const handleKeywordChange = (event) => {
    if (disabled) {
      return
    }
    onKeywordChange?.(event.target.value)
  }

  const handleSortKeyChange = (event) => {
    if (disabled) {
      return
    }
    onSortChange?.(event.target.value, sortDirection)
  }

  const handleSortDirectionChange = (event) => {
    if (disabled) {
      return
    }
    onSortChange?.(sortKey, event.target.value)
  }

  const handleResetClick = () => {
    if (disabled || !hasActiveQuery) {
      return
    }
    onReset?.()
    if (searchInputRef.current && !searchInputRef.current.disabled) {
      searchInputRef.current.focus()
    }
  }

  return (
    <section className="query-toolbar" aria-label={ariaLabel}>
      <fieldset className="query-toolbar__fieldset" disabled={disabled}>
        <div className="query-controls-grid">
          <div className="query-field query-field--search">
            <label className="query-field__label" htmlFor={searchInputId}>
              {searchLabel}
            </label>
            <input
              ref={searchInputRef}
              id={searchInputId}
              className="query-input"
              type="search"
              value={keyword}
              placeholder={searchPlaceholder}
              onChange={handleKeywordChange}
              disabled={disabled}
            />
          </div>

          {children}

          <div className="query-field">
            <label className="query-field__label" htmlFor={sortKeyId}>
              정렬 기준
            </label>
            <select
              id={sortKeyId}
              className="query-select"
              value={sortKey}
              onChange={handleSortKeyChange}
              disabled={disabled}
            >
              {safeSortOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="query-field">
            <label className="query-field__label" htmlFor={sortDirectionId}>
              정렬 방향
            </label>
            <select
              id={sortDirectionId}
              className="query-select"
              value={sortDirection}
              onChange={handleSortDirectionChange}
              disabled={disabled}
            >
              <option value="asc">오름차순</option>
              <option value="desc">내림차순</option>
            </select>
          </div>

          <div className="query-field query-field--action">
            <button
              type="button"
              className="btn btn--secondary query-reset-btn"
              onClick={handleResetClick}
              disabled={disabled || !hasActiveQuery}
            >
              검색 조건 초기화
            </button>
          </div>
        </div>

        <div className="query-status-row" role="status" aria-live="polite">
          {hasErrors
            ? `전체 ${totalCount}건 (필터 입력 오류 확인 필요)`
            : `전체 ${totalCount}건 중 ${filteredCount}건 표시`}
        </div>

        {hasErrors && (
          <div
            className="query-error-summary"
            role="alert"
            aria-live="assertive"
          >
            <ul className="query-error-summary__list">
              {errorEntries.map(([errorKey, message]) => (
                <li key={errorKey} id={`${searchInputId}-error-${errorKey}`}>
                  {message}
                </li>
              ))}
            </ul>
          </div>
        )}
      </fieldset>
    </section>
  )
}

export default TableQueryBar
