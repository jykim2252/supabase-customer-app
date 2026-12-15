import { useCallback, useMemo, useState } from 'react'
import { applyTableQuery } from '../utils/tableQueryUtils'

const EMPTY_OBJECT = Object.freeze({})
const EMPTY_ARRAY = Object.freeze([])

/**
 * Data Explorer V4.0 공통 테이블 검색·필터·정렬 로컬 상태 관리 Custom Hook.
 *
 * - React 컴포넌트 메모리 내 로컬 상태만 관리하며 외부 I/O(fetch, Storage, History)를 수행하지 않는다.
 * - 렌더링 차단(isBlocked)과 호출 시점 동기 가드(isBlockedNow)를 결합해 모든 액션을 독립 보호한다.
 * - 동일 세션 내 rows 갱신 시 기존 검색·필터·정렬 조건을 새 배열에 재적용하며,
 *   사라진 필터 옵션을 임의로 전체로 확장하지 않는다.
 *
 * @template T
 * @param {{
 *   rows?: readonly T[],
 *   initialFilters?: Record<string, string>,
 *   defaultSort?: { key?: string, direction?: 'asc' | 'desc' },
 *   queryConfig?: {
 *     searchFields?: readonly string[],
 *     sortConfig?: Record<string, { type: 'id' | 'text' | 'number' | 'date', getValue?: (row: T) => unknown }>,
 *     buildPredicates?: (filters: Record<string, string>) => readonly ((row: T) => boolean)[],
 *     validateFilters?: (filters: Record<string, string>) => Record<string, string>,
 *     getRowId?: (row: T) => unknown,
 *   },
 *   isBlocked?: boolean,
 *   isBlockedNow?: () => boolean,
 * }} [params] Hook 설정
 * @returns {{
 *   keyword: string,
 *   filters: Record<string, string>,
 *   sortKey: string,
 *   sortDirection: 'asc' | 'desc',
 *   visibleRows: T[],
 *   totalCount: number,
 *   filteredCount: number,
 *   hasActiveQuery: boolean,
 *   isFilterEmpty: boolean,
 *   hasValidationError: boolean,
 *   validationErrors: Record<string, string>,
 *   setKeyword: (nextKeyword: string) => void,
 *   setFilter: (filterName: string, nextValue: string) => void,
 *   setSort: (nextKey: string, nextDirection?: 'asc' | 'desc') => void,
 *   resetQuery: () => void,
 * }} 상태, 파생값 및 액션 객체
 */
export function useTableQuery(params = {}) {
  const safeParams = params && typeof params === 'object' ? params : EMPTY_OBJECT
  const {
    rows = EMPTY_ARRAY,
    initialFilters = EMPTY_OBJECT,
    defaultSort = EMPTY_OBJECT,
    queryConfig = EMPTY_OBJECT,
    isBlocked = false,
    isBlockedNow,
  } = safeParams

  const safeRows = Array.isArray(rows) ? rows : EMPTY_ARRAY
  const safeInitialFilters =
    initialFilters && typeof initialFilters === 'object'
      ? initialFilters
      : EMPTY_OBJECT
  const safeQueryConfig =
    queryConfig && typeof queryConfig === 'object' ? queryConfig : EMPTY_OBJECT
  const safeSortConfig =
    safeQueryConfig.sortConfig &&
    typeof safeQueryConfig.sortConfig === 'object' &&
    !Array.isArray(safeQueryConfig.sortConfig)
      ? safeQueryConfig.sortConfig
      : EMPTY_OBJECT

  // DCR-13C2-02: 기본 정렬 키는 내장 'id' 또는 sortConfig 자체 등록 키만 허용한다.
  // 미등록·유보·상속 프로퍼티 키는 방향과 무관하게 'id'/'asc'로 정규화한다.
  const rawDefaultSortKey =
    typeof defaultSort?.key === 'string' ? defaultSort.key : ''
  const isDefaultSortKeyValid =
    rawDefaultSortKey === 'id' ||
    (rawDefaultSortKey !== '' &&
      Object.hasOwn(safeSortConfig, rawDefaultSortKey))

  const defaultSortKey = isDefaultSortKeyValid ? rawDefaultSortKey : 'id'
  const defaultSortDirection =
    isDefaultSortKeyValid && defaultSort?.direction === 'desc' ? 'desc' : 'asc'

  const [keyword, setKeywordState] = useState('')
  const [filters, setFiltersState] = useState(() => ({ ...safeInitialFilters }))
  const [sortKey, setSortKeyState] = useState(defaultSortKey)
  const [sortDirection, setSortDirectionState] = useState(defaultSortDirection)

  /**
   * 렌더링 가드(isBlocked)와 호출 시점 동기 가드(isBlockedNow)를 OR 결합해 차단 여부를 판정한다.
   */
  const checkActionBlocked = useCallback(() => {
    if (isBlocked) {
      return true
    }
    if (typeof isBlockedNow === 'function' && isBlockedNow()) {
      return true
    }
    return false
  }, [isBlocked, isBlockedNow])

  const setKeyword = useCallback(
    (nextKeyword) => {
      if (checkActionBlocked()) {
        return
      }
      setKeywordState(typeof nextKeyword === 'string' ? nextKeyword : '')
    },
    [checkActionBlocked],
  )

  const setFilter = useCallback(
    (filterName, nextValue) => {
      if (checkActionBlocked()) {
        return
      }
      if (
        typeof filterName !== 'string' ||
        !Object.hasOwn(safeInitialFilters, filterName)
      ) {
        return
      }
      const normalizedValue = typeof nextValue === 'string' ? nextValue : ''
      setFiltersState((prev) => ({
        ...prev,
        [filterName]: normalizedValue,
      }))
    },
    [checkActionBlocked, safeInitialFilters],
  )

  const setSort = useCallback(
    (nextKey, nextDirection = 'asc') => {
      if (checkActionBlocked()) {
        return
      }

      const isAllowedKey =
        typeof nextKey === 'string' &&
        nextKey !== '' &&
        (nextKey === 'id' || Object.hasOwn(safeSortConfig, nextKey))
      if (!isAllowedKey) {
        return
      }

      const normalizedDirection = nextDirection === 'desc' ? 'desc' : 'asc'
      setSortKeyState(nextKey)
      setSortDirectionState(normalizedDirection)
    },
    [checkActionBlocked, safeSortConfig],
  )

  const resetQuery = useCallback(() => {
    if (checkActionBlocked()) {
      return
    }
    setKeywordState('')
    setFiltersState({ ...safeInitialFilters })
    setSortKeyState(defaultSortKey)
    setSortDirectionState(defaultSortDirection)
  }, [
    checkActionBlocked,
    defaultSortDirection,
    defaultSortKey,
    safeInitialFilters,
  ])

  const validationErrors = useMemo(() => {
    if (typeof safeQueryConfig.validateFilters !== 'function') {
      return {}
    }
    const rawErrors = safeQueryConfig.validateFilters(filters)
    if (!rawErrors || typeof rawErrors !== 'object') {
      return {}
    }
    const cleaned = {}
    for (const [key, message] of Object.entries(rawErrors)) {
      if (typeof message === 'string' && message.trim() !== '') {
        cleaned[key] = message
      }
    }
    return cleaned
  }, [filters, safeQueryConfig])

  const hasValidationError = Object.keys(validationErrors).length > 0

  const visibleRows = useMemo(() => {
    if (hasValidationError) {
      return []
    }
    const filterPredicates =
      typeof safeQueryConfig.buildPredicates === 'function'
        ? safeQueryConfig.buildPredicates(filters)
        : EMPTY_ARRAY

    return applyTableQuery(safeRows, {
      keyword,
      searchFields: safeQueryConfig.searchFields,
      filterPredicates,
      sortKey,
      sortDirection,
      sortConfig: safeSortConfig,
      getRowId: safeQueryConfig.getRowId,
    })
  }, [
    filters,
    hasValidationError,
    keyword,
    safeQueryConfig,
    safeRows,
    safeSortConfig,
    sortDirection,
    sortKey,
  ])

  const totalCount = safeRows.length
  const filteredCount = visibleRows.length

  const hasActiveQuery = useMemo(() => {
    if (keyword.trim() !== '') {
      return true
    }
    if (sortKey !== defaultSortKey || sortDirection !== defaultSortDirection) {
      return true
    }
    for (const key of Object.keys(safeInitialFilters)) {
      if (filters[key] !== safeInitialFilters[key]) {
        return true
      }
    }
    return false
  }, [
    defaultSortDirection,
    defaultSortKey,
    filters,
    keyword,
    safeInitialFilters,
    sortDirection,
    sortKey,
  ])

  const isFilterEmpty =
    totalCount > 0 && !hasValidationError && filteredCount === 0

  return {
    keyword,
    filters,
    sortKey,
    sortDirection,
    visibleRows,
    totalCount,
    filteredCount,
    hasActiveQuery,
    isFilterEmpty,
    hasValidationError,
    validationErrors,
    setKeyword,
    setFilter,
    setSort,
    resetQuery,
  }
}
