import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useTableQuery } from '../src/hooks/useTableQuery'

const INITIAL_FILTERS = Object.freeze({
  city: '',
  minAge: '',
  maxAge: '',
})

const DEFAULT_SORT = Object.freeze({
  key: 'id',
  direction: 'asc',
})

const SAMPLE_ROWS = Object.freeze([
  Object.freeze({
    id: 9001,
    name: '[MOCK] 김시험',
    email: 'synthetic-a@test.invalid',
    city: '서울',
    age: 31,
  }),
  Object.freeze({
    id: 9002,
    name: '[MOCK] 이검증',
    email: 'synthetic-b@test.invalid',
    city: '부산',
    age: 28,
  }),
  Object.freeze({
    id: 9003,
    name: '[MOCK] 박합성',
    email: 'synthetic-c@test.invalid',
    city: '서울',
    age: 42,
  }),
])

const REFRESHED_ROWS_FOR_REAPPLY = Object.freeze([
  Object.freeze({
    id: 9010,
    name: '[MOCK] 김새로',
    email: 'synthetic-d@test.invalid',
    city: '부산',
    age: 24,
  }),
  Object.freeze({
    id: 9011,
    name: '[MOCK] 박새로',
    email: 'synthetic-e@test.invalid',
    city: '대전',
    age: 35,
  }),
  Object.freeze({
    id: 9012,
    name: '[MOCK] 이새로',
    email: 'synthetic-g@test.invalid',
    city: '부산',
    age: 45,
  }),
  Object.freeze({
    id: 9013,
    name: '[MOCK] 최일반',
    email: 'synthetic-h@test.invalid',
    city: '부산',
    age: 50,
  }),
])

const REFRESHED_ROWS_WITHOUT_BUSAN = Object.freeze([
  Object.freeze({
    id: 9020,
    name: '[MOCK] 한대전',
    email: 'synthetic-f@test.invalid',
    city: '대전',
    age: 39,
  }),
])

const SAMPLE_QUERY_CONFIG = {
  searchFields: ['name', 'email', 'city'],
  sortConfig: {
    id: { type: 'id' },
    name: { type: 'text' },
    age: { type: 'number' },
  },
  getRowId: (row) => row.id,
  validateFilters: (filters) => {
    const errors = {}
    const hasMin = filters.minAge.trim() !== ''
    const hasMax = filters.maxAge.trim() !== ''
    const minVal = hasMin ? Number(filters.minAge.trim()) : null
    const maxVal = hasMax ? Number(filters.maxAge.trim()) : null

    if (hasMin && (!Number.isFinite(minVal) || minVal < 0)) {
      errors.minAge = '최소 나이는 0 이상의 숫자여야 합니다.'
    }
    if (hasMax && (!Number.isFinite(maxVal) || maxVal < 0)) {
      errors.maxAge = '최대 나이는 0 이상의 숫자여야 합니다.'
    }
    if (!errors.minAge && !errors.maxAge && hasMin && hasMax && minVal > maxVal) {
      errors.ageRange = '최소 나이는 최대 나이보다 클 수 없습니다.'
    }
    return errors
  },
  buildPredicates: (filters) => {
    const predicates = []
    if (filters.city.trim() !== '') {
      predicates.push(
        (row) => (row.city ?? '').trim() === filters.city.trim(),
      )
    }
    if (filters.minAge.trim() !== '') {
      const minVal = Number(filters.minAge.trim())
      predicates.push(
        (row) => typeof row.age === 'number' && row.age >= minVal,
      )
    }
    if (filters.maxAge.trim() !== '') {
      const maxVal = Number(filters.maxAge.trim())
      predicates.push(
        (row) => typeof row.age === 'number' && row.age <= maxVal,
      )
    }
    return predicates
  },
}

/**
 * Storage 객체의 현재 키-값 스냅샷을 일반 객체로 반환한다.
 *
 * @param {Storage} storage 대상 Web Storage
 * @returns {Record<string, string | null>} 스냅샷 객체
 */
function snapshotStorage(storage) {
  const entries = {}
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i)
    if (key !== null) {
      entries[key] = storage.getItem(key)
    }
  }
  return entries
}

describe('Step 13-C1A: useTableQuery Custom Hook 상태·가드 계약 시험', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    window.localStorage.removeItem('sb-mock-auth-token')
    window.sessionStorage.removeItem('sb-mock-session-marker')
  })

  it('TQH-01: 초기 마운트 시 기본 검색·필터·정렬 상태와 파생 건수를 정확하게 반환한다', () => {
    const { result } = renderHook(() =>
      useTableQuery({
        rows: SAMPLE_ROWS,
        initialFilters: INITIAL_FILTERS,
        defaultSort: DEFAULT_SORT,
        queryConfig: SAMPLE_QUERY_CONFIG,
      }),
    )

    expect(result.current.keyword).toBe('')
    expect(result.current.filters).toEqual(INITIAL_FILTERS)
    expect(result.current.sortKey).toBe('id')
    expect(result.current.sortDirection).toBe('asc')
    expect(result.current.totalCount).toBe(3)
    expect(result.current.filteredCount).toBe(3)
    expect(result.current.visibleRows.map((r) => r.id)).toEqual([
      9001, 9002, 9003,
    ])
    expect(result.current.hasActiveQuery).toBe(false)
    expect(result.current.isFilterEmpty).toBe(false)
    expect(result.current.hasValidationError).toBe(false)
    expect(result.current.validationErrors).toEqual({})
  })

  it('TQH-02: setKeyword·setFilter·setSort 조합 호출 시 파생 데이터, 결과 건수 및 hasActiveQuery를 일관 갱신한다', () => {
    const { result } = renderHook(() =>
      useTableQuery({
        rows: SAMPLE_ROWS,
        initialFilters: INITIAL_FILTERS,
        defaultSort: DEFAULT_SORT,
        queryConfig: SAMPLE_QUERY_CONFIG,
      }),
    )

    act(() => {
      result.current.setFilter('city', '서울')
      result.current.setSort('age', 'desc')
    })
    expect(result.current.visibleRows.map((r) => r.id)).toEqual([9003, 9001])
    expect(result.current.filteredCount).toBe(2)
    expect(result.current.hasActiveQuery).toBe(true)

    act(() => {
      result.current.setKeyword('김시험')
    })
    expect(result.current.visibleRows.map((r) => r.id)).toEqual([9001])
    expect(result.current.filteredCount).toBe(1)
    expect(result.current.totalCount).toBe(3)
  })

  it('TQH-03: resetQuery 호출 시 검색어·필터·정렬을 초기값으로 일괄 복원하고 전체 행을 되돌린다', () => {
    const { result } = renderHook(() =>
      useTableQuery({
        rows: SAMPLE_ROWS,
        initialFilters: INITIAL_FILTERS,
        defaultSort: DEFAULT_SORT,
        queryConfig: SAMPLE_QUERY_CONFIG,
      }),
    )

    act(() => {
      result.current.setKeyword('이검증')
      result.current.setFilter('city', '부산')
      result.current.setSort('age', 'desc')
    })
    expect(result.current.hasActiveQuery).toBe(true)
    expect(result.current.filteredCount).toBe(1)

    act(() => {
      result.current.resetQuery()
    })
    expect(result.current.keyword).toBe('')
    expect(result.current.filters).toEqual(INITIAL_FILTERS)
    expect(result.current.sortKey).toBe('id')
    expect(result.current.sortDirection).toBe('asc')
    expect(result.current.hasActiveQuery).toBe(false)
    expect(result.current.filteredCount).toBe(3)
  })

  it('TQH-04: 원본 0건(rows=[])과 필터 결과 0건(isFilterEmpty=true) 상태를 명확히 구분한다', () => {
    const { result, rerender } = renderHook(
      ({ rows }) =>
        useTableQuery({
          rows,
          initialFilters: INITIAL_FILTERS,
          defaultSort: DEFAULT_SORT,
          queryConfig: SAMPLE_QUERY_CONFIG,
        }),
      { initialProps: { rows: [] } },
    )

    // 원본 0건 -> isFilterEmpty는 false여야 함
    expect(result.current.totalCount).toBe(0)
    expect(result.current.filteredCount).toBe(0)
    expect(result.current.isFilterEmpty).toBe(false)

    rerender({ rows: SAMPLE_ROWS })
    act(() => {
      result.current.setKeyword('존재하지않는고객')
    })

    expect(result.current.totalCount).toBe(3)
    expect(result.current.filteredCount).toBe(0)
    expect(result.current.isFilterEmpty).toBe(true)
    expect(result.current.validationErrors).toEqual({})
  })

  it('TQH-05: 필터 입력 오류 시 hasValidationError·validationErrors와 빈 visibleRows를 반환하고 입력 수정 및 resetQuery 초기화로 각각 복구한다', () => {
    const { result } = renderHook(() =>
      useTableQuery({
        rows: SAMPLE_ROWS,
        initialFilters: INITIAL_FILTERS,
        defaultSort: DEFAULT_SORT,
        queryConfig: SAMPLE_QUERY_CONFIG,
      }),
    )

    // 1) 정상 초기 상태
    expect(result.current.hasValidationError).toBe(false)
    expect(result.current.validationErrors).toEqual({})
    expect(result.current.visibleRows.map((r) => r.id)).toEqual([
      9001, 9002, 9003,
    ])

    // 2) 잘못된 범위 입력 (최소 50 > 최대 20)
    act(() => {
      result.current.setFilter('minAge', '50')
      result.current.setFilter('maxAge', '20')
    })

    expect(result.current.hasValidationError).toBe(true)
    expect(result.current.validationErrors.ageRange).toBeTruthy()
    expect(result.current.visibleRows).toEqual([])
    expect(result.current.filteredCount).toBe(0)
    expect(result.current.isFilterEmpty).toBe(false)

    // 3) 입력값 수정에 의한 복구 (최소 25, 최대 35)
    act(() => {
      result.current.setFilter('minAge', '25')
      result.current.setFilter('maxAge', '35')
    })
    expect(result.current.hasValidationError).toBe(false)
    expect(result.current.validationErrors).toEqual({})
    expect(result.current.visibleRows.map((r) => r.id)).toEqual([9001, 9002])

    // 4) 다시 오류 상태(검색어·필터·비기본 정렬 포함) 구성 후 resetQuery()로 초기화 복구
    act(() => {
      result.current.setKeyword('이검증')
      result.current.setFilter('city', '부산')
      result.current.setFilter('minAge', '60')
      result.current.setFilter('maxAge', '10')
      result.current.setSort('age', 'desc')
    })
    expect(result.current.hasValidationError).toBe(true)
    expect(result.current.validationErrors.ageRange).toBeTruthy()
    expect(result.current.visibleRows).toEqual([])

    act(() => {
      result.current.resetQuery()
    })
    expect(result.current.hasValidationError).toBe(false)
    expect(result.current.validationErrors).toEqual({})
    expect(result.current.keyword).toBe('')
    expect(result.current.filters).toEqual(INITIAL_FILTERS)
    expect(result.current.sortKey).toBe('id')
    expect(result.current.sortDirection).toBe('asc')
    expect(result.current.hasActiveQuery).toBe(false)
    expect(result.current.filteredCount).toBe(3)
    expect(result.current.visibleRows.map((r) => r.id)).toEqual([
      9001, 9002, 9003,
    ])
  })

  it('TQH-06A: isBlocked=false이고 isBlockedNow=false일 때 4개 액션(setKeyword, setFilter, setSort, resetQuery)이 모두 정상 동작한다', () => {
    const { result } = renderHook(() =>
      useTableQuery({
        rows: SAMPLE_ROWS,
        initialFilters: INITIAL_FILTERS,
        defaultSort: DEFAULT_SORT,
        queryConfig: SAMPLE_QUERY_CONFIG,
        isBlocked: false,
        isBlockedNow: () => false,
      }),
    )

    act(() => {
      result.current.setKeyword('서울')
      result.current.setFilter('city', '서울')
      result.current.setSort('age', 'desc')
    })
    expect(result.current.keyword).toBe('서울')
    expect(result.current.filters.city).toBe('서울')
    expect(result.current.sortKey).toBe('age')
    expect(result.current.sortDirection).toBe('desc')

    act(() => {
      result.current.resetQuery()
    })
    expect(result.current.keyword).toBe('')
    expect(result.current.filters.city).toBe('')
    expect(result.current.sortKey).toBe('id')
    expect(result.current.sortDirection).toBe('asc')
  })

  it('TQH-06B: 렌더링 가드(isBlocked=true)만 활성일 때 초기값과 다른 변경 요청 및 활성 상태 resetQuery를 모두 차단한다', () => {
    const { result, rerender } = renderHook(
      ({ isBlocked }) =>
        useTableQuery({
          rows: SAMPLE_ROWS,
          initialFilters: INITIAL_FILTERS,
          defaultSort: DEFAULT_SORT,
          queryConfig: SAMPLE_QUERY_CONFIG,
          isBlocked,
          isBlockedNow: () => false,
        }),
      { initialProps: { isBlocked: false } },
    )

    // 활성 검색 조건 선행 구성
    act(() => {
      result.current.setKeyword('김시험')
      result.current.setFilter('city', '서울')
      result.current.setSort('age', 'desc')
    })

    rerender({ isBlocked: true })

    act(() => {
      result.current.setKeyword('다른검색어')
      result.current.setFilter('city', '부산')
      result.current.setSort('name', 'asc')
      result.current.resetQuery()
    })

    expect(result.current.keyword).toBe('김시험')
    expect(result.current.filters.city).toBe('서울')
    expect(result.current.sortKey).toBe('age')
    expect(result.current.sortDirection).toBe('desc')
  })

  it('TQH-06C: 동기 가드(isBlockedNow=true)만 활성일 때 초기값과 다른 변경 요청 및 활성 상태 resetQuery를 모두 차단한다', () => {
    let blockedNow = false
    const { result } = renderHook(() =>
      useTableQuery({
        rows: SAMPLE_ROWS,
        initialFilters: INITIAL_FILTERS,
        defaultSort: DEFAULT_SORT,
        queryConfig: SAMPLE_QUERY_CONFIG,
        isBlocked: false,
        isBlockedNow: () => blockedNow,
      }),
    )

    act(() => {
      result.current.setKeyword('김시험')
      result.current.setFilter('city', '서울')
      result.current.setSort('age', 'desc')
    })

    blockedNow = true
    act(() => {
      result.current.setKeyword('차단대상검색어')
      result.current.setFilter('city', '부산')
      result.current.setSort('name', 'asc')
      result.current.resetQuery()
    })

    expect(result.current.keyword).toBe('김시험')
    expect(result.current.filters.city).toBe('서울')
    expect(result.current.sortKey).toBe('age')
    expect(result.current.sortDirection).toBe('desc')
  })

  it('TQH-06D: 렌더링 이후 리렌더링 없이 동기 가드가 false에서 true로 전환된 동일 틱에서 4개 액션 모두 즉시 차단된다', () => {
    const syncBlockedRef = { current: false }
    const { result } = renderHook(() =>
      useTableQuery({
        rows: SAMPLE_ROWS,
        initialFilters: INITIAL_FILTERS,
        defaultSort: DEFAULT_SORT,
        queryConfig: SAMPLE_QUERY_CONFIG,
        isBlocked: false,
        isBlockedNow: () => syncBlockedRef.current,
      }),
    )

    act(() => {
      result.current.setKeyword('초기활성조건')
      result.current.setFilter('city', '서울')
      result.current.setSort('name', 'desc')
    })

    // 리렌더링 없이 동기 Ref만 전환 후 즉시 액션 호출
    act(() => {
      syncBlockedRef.current = true
      result.current.setKeyword('동일틱침투검색어')
      result.current.setFilter('city', '부산')
      result.current.setSort('age', 'asc')
      result.current.resetQuery()
    })

    expect(result.current.keyword).toBe('초기활성조건')
    expect(result.current.filters.city).toBe('서울')
    expect(result.current.sortKey).toBe('name')
    expect(result.current.sortDirection).toBe('desc')
  })

  it('TQH-06E: 동기 가드가 true에서 false로 복구되면(isBlocked=false) 4개 액션이 다시 정상 동작한다', () => {
    const syncBlockedRef = { current: true }
    const { result } = renderHook(() =>
      useTableQuery({
        rows: SAMPLE_ROWS,
        initialFilters: INITIAL_FILTERS,
        defaultSort: DEFAULT_SORT,
        queryConfig: SAMPLE_QUERY_CONFIG,
        isBlocked: false,
        isBlockedNow: () => syncBlockedRef.current,
      }),
    )

    // 차단 상태에서는 변경 불가
    act(() => {
      result.current.setKeyword('차단됨')
    })
    expect(result.current.keyword).toBe('')

    // 동기 가드 복구 후 정상 변경 및 초기화
    syncBlockedRef.current = false
    act(() => {
      result.current.setKeyword('복구후검색')
      result.current.setFilter('city', '부산')
      result.current.setSort('age', 'desc')
    })
    expect(result.current.keyword).toBe('복구후검색')
    expect(result.current.filters.city).toBe('부산')
    expect(result.current.sortKey).toBe('age')

    act(() => {
      result.current.resetQuery()
    })
    expect(result.current.keyword).toBe('')
    expect(result.current.filters.city).toBe('')
    expect(result.current.sortKey).toBe('id')
  })

  it('TQH-06F: 활성 검색 조건 상태에서 차단될 때 setKeyword, setFilter, setSort, resetQuery 각각이 독립적으로 상태 변이 0건을 보장한다', () => {
    const syncBlockedRef = { current: false }
    const { result } = renderHook(() =>
      useTableQuery({
        rows: SAMPLE_ROWS,
        initialFilters: INITIAL_FILTERS,
        defaultSort: DEFAULT_SORT,
        queryConfig: SAMPLE_QUERY_CONFIG,
        isBlocked: false,
        isBlockedNow: () => syncBlockedRef.current,
      }),
    )

    act(() => {
      result.current.setKeyword('활성키워드')
      result.current.setFilter('city', '서울')
      result.current.setSort('age', 'desc')
    })
    expect(result.current.hasActiveQuery).toBe(true)

    syncBlockedRef.current = true

    act(() => {
      result.current.setKeyword('변경시도1')
    })
    expect(result.current.keyword).toBe('활성키워드')

    act(() => {
      result.current.setFilter('city', '부산')
    })
    expect(result.current.filters.city).toBe('서울')

    act(() => {
      result.current.setSort('name', 'asc')
    })
    expect(result.current.sortKey).toBe('age')
    expect(result.current.sortDirection).toBe('desc')

    act(() => {
      result.current.resetQuery()
    })
    expect(result.current.keyword).toBe('활성키워드')
    expect(result.current.filters.city).toBe('서울')
    expect(result.current.sortKey).toBe('age')
    expect(result.current.hasActiveQuery).toBe(true)
  })

  it('TQH-06G: 제12.1절 보완 - 동기 가드가 true에서 false로 복구되더라도 렌더링 가드(isBlocked=true)가 유지되면 4개 액션은 계속 차단된다', () => {
    const syncBlockedRef = { current: true }
    const { result, rerender } = renderHook(
      ({ isBlocked }) =>
        useTableQuery({
          rows: SAMPLE_ROWS,
          initialFilters: INITIAL_FILTERS,
          defaultSort: DEFAULT_SORT,
          queryConfig: SAMPLE_QUERY_CONFIG,
          isBlocked,
          isBlockedNow: () => syncBlockedRef.current,
        }),
      { initialProps: { isBlocked: false } },
    )

    syncBlockedRef.current = false
    act(() => {
      result.current.setKeyword('유지키워드')
      result.current.setFilter('city', '서울')
      result.current.setSort('age', 'desc')
    })

    syncBlockedRef.current = true
    rerender({ isBlocked: true })

    // 동기 가드만 복구, 렌더링 가드는 여전히 true
    syncBlockedRef.current = false
    act(() => {
      result.current.setKeyword('차단유지검색')
      result.current.setFilter('city', '부산')
      result.current.setSort('name', 'asc')
      result.current.resetQuery()
    })

    expect(result.current.keyword).toBe('유지키워드')
    expect(result.current.filters.city).toBe('서울')
    expect(result.current.sortKey).toBe('age')
    expect(result.current.sortDirection).toBe('desc')
  })

  it('TQH-07: 동일 세션 내 rows prop이 새 배열로 갱신되면 검색어·지역 필터·정렬 키·정렬 방향이 모두 유지되어 새 응답에 재적용된다', () => {
    const { result, rerender } = renderHook(
      ({ rows }) =>
        useTableQuery({
          rows,
          initialFilters: INITIAL_FILTERS,
          defaultSort: DEFAULT_SORT,
          queryConfig: SAMPLE_QUERY_CONFIG,
        }),
      { initialProps: { rows: SAMPLE_ROWS } },
    )

    // 새 응답 도착 전 비어 있지 않은 검색어·활성 지역 필터·비기본 정렬 키 및 방향 설정
    act(() => {
      result.current.setKeyword('새로')
      result.current.setFilter('city', '부산')
      result.current.setSort('age', 'desc')
    })

    rerender({ rows: REFRESHED_ROWS_FOR_REAPPLY })

    expect(result.current.keyword).toBe('새로')
    expect(result.current.filters.city).toBe('부산')
    expect(result.current.sortKey).toBe('age')
    expect(result.current.sortDirection).toBe('desc')
    // 검색어('새로') + 지역('부산') 모두 만족하는 2건(9012:45세, 9010:24세)이 age 내림차순으로 정렬됨
    expect(result.current.visibleRows.map((r) => r.id)).toEqual([9012, 9010])
    expect(result.current.totalCount).toBe(4)
    expect(result.current.filteredCount).toBe(2)
  })

  it('TQH-08: 새로고침 새 응답에서 선택된 필터 옵션(부산)이 사라져도 조건을 임의로 전체로 확장하지 않고 0건 상태를 유지한다', () => {
    const { result, rerender } = renderHook(
      ({ rows }) =>
        useTableQuery({
          rows,
          initialFilters: INITIAL_FILTERS,
          defaultSort: DEFAULT_SORT,
          queryConfig: SAMPLE_QUERY_CONFIG,
        }),
      { initialProps: { rows: SAMPLE_ROWS } },
    )

    act(() => {
      result.current.setFilter('city', '부산')
    })
    expect(result.current.visibleRows.map((r) => r.id)).toEqual([9002])

    rerender({ rows: REFRESHED_ROWS_WITHOUT_BUSAN })
    expect(result.current.filters.city).toBe('부산')
    expect(result.current.visibleRows).toEqual([])
    expect(result.current.filteredCount).toBe(0)
    expect(result.current.isFilterEmpty).toBe(true)
  })

  it('TQH-09: 활성 필터·비기본 정렬 상태에서 미등록 filterName과 유보/미등록 sortKey를 각각 독립 차단하고 기존 유효 상태를 보존한다', () => {
    const { result } = renderHook(() =>
      useTableQuery({
        rows: SAMPLE_ROWS,
        initialFilters: INITIAL_FILTERS,
        defaultSort: DEFAULT_SORT,
        queryConfig: SAMPLE_QUERY_CONFIG,
      }),
    )

    // 선행 조건: 유효한 비기본 활성 필터 및 정렬 설정
    act(() => {
      result.current.setFilter('city', '서울')
      result.current.setSort('age', 'desc')
    })
    expect(result.current.filters).toEqual({
      city: '서울',
      minAge: '',
      maxAge: '',
    })
    expect(result.current.sortKey).toBe('age')
    expect(result.current.sortDirection).toBe('desc')
    expect(result.current.visibleRows.map((r) => r.id)).toEqual([9003, 9001])

    // 1) 미등록 filterName 독립 차단 -> 기존 유효 상태 보존
    act(() => {
      result.current.setFilter('unregisteredFilter', 'hack')
    })
    expect(result.current.filters).toEqual({
      city: '서울',
      minAge: '',
      maxAge: '',
    })
    expect(Object.hasOwn(result.current.filters, 'unregisteredFilter')).toBe(
      false,
    )
    expect(result.current.sortKey).toBe('age')
    expect(result.current.sortDirection).toBe('desc')

    // 2) 유보된 sortKey(calculatedAmount) 독립 차단 -> 기본값 초기화 없이 기존 정렬 유지
    act(() => {
      result.current.setSort('calculatedAmount', 'asc')
    })
    expect(result.current.sortKey).toBe('age')
    expect(result.current.sortDirection).toBe('desc')
    expect(result.current.filters.city).toBe('서울')

    // 3) 미등록 sortKey(nonexistentSortKey) 독립 차단 -> 기존 정렬 유지
    act(() => {
      result.current.setSort('nonexistentSortKey', 'asc')
    })
    expect(result.current.sortKey).toBe('age')
    expect(result.current.sortDirection).toBe('desc')
    expect(result.current.filters.city).toBe('서울')

    // 4) 유효한 sortKey + 잘못된 sortDirection -> asc 폴백 별도 검증
    act(() => {
      result.current.setSort('name', 'invalid-dir')
    })
    expect(result.current.sortKey).toBe('name')
    expect(result.current.sortDirection).toBe('asc')
  })

  it('TQH-10: 검색·필터·정렬·resetQuery 각 조작이 실제 로컬 상태를 변경하는 동안 fetch, Web Storage 및 History API 증가량이 0건이다', () => {
    window.localStorage.setItem(
      'sb-mock-auth-token',
      '{"token":"synthetic-auth-marker"}',
    )
    window.sessionStorage.setItem('sb-mock-session-marker', 'synthetic-keep')

    // setupTests.js:26에서 globalThis.fetch가 Vitest Mock으로 스텁됨을 확인
    expect(vi.isMockFunction(globalThis.fetch)).toBe(true)
    const beforeFetchCalls = globalThis.fetch.mock.calls.length

    const beforeLocal = snapshotStorage(window.localStorage)
    const beforeSession = snapshotStorage(window.sessionStorage)
    const beforeHash = window.location.hash
    const beforeSearch = window.location.search

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
    const removeItemSpy = vi.spyOn(Storage.prototype, 'removeItem')
    const clearSpy = vi.spyOn(Storage.prototype, 'clear')
    const pushStateSpy = vi.spyOn(window.history, 'pushState')
    const replaceStateSpy = vi.spyOn(window.history, 'replaceState')

    const assertZeroSideEffects = () => {
      expect(globalThis.fetch.mock.calls.length - beforeFetchCalls).toBe(0)
      expect(setItemSpy).not.toHaveBeenCalled()
      expect(removeItemSpy).not.toHaveBeenCalled()
      expect(clearSpy).not.toHaveBeenCalled()
      expect(pushStateSpy).not.toHaveBeenCalled()
      expect(replaceStateSpy).not.toHaveBeenCalled()
      expect(snapshotStorage(window.localStorage)).toEqual(beforeLocal)
      expect(snapshotStorage(window.sessionStorage)).toEqual(beforeSession)
      expect(window.location.hash).toBe(beforeHash)
      expect(window.location.search).toBe(beforeSearch)
    }

    const { result } = renderHook(() =>
      useTableQuery({
        rows: SAMPLE_ROWS,
        initialFilters: INITIAL_FILTERS,
        defaultSort: DEFAULT_SORT,
        queryConfig: SAMPLE_QUERY_CONFIG,
      }),
    )

    // 1) 검색어 변경
    act(() => {
      result.current.setKeyword('김시험')
    })
    expect(result.current.keyword).toBe('김시험')
    expect(result.current.filteredCount).toBe(1)
    assertZeroSideEffects()

    // 2) 필터 변경
    act(() => {
      result.current.setFilter('city', '서울')
    })
    expect(result.current.filters.city).toBe('서울')
    assertZeroSideEffects()

    // 3) 정렬 변경
    act(() => {
      result.current.setSort('age', 'desc')
    })
    expect(result.current.sortKey).toBe('age')
    expect(result.current.sortDirection).toBe('desc')
    assertZeroSideEffects()

    // 4) resetQuery 초기화
    act(() => {
      result.current.resetQuery()
    })
    expect(result.current.keyword).toBe('')
    expect(result.current.filters).toEqual(INITIAL_FILTERS)
    expect(result.current.sortKey).toBe('id')
    expect(result.current.sortDirection).toBe('asc')
    expect(result.current.filteredCount).toBe(3)
    assertZeroSideEffects()
  })

  it('TQH-11: 제12절 보완 - 복수의 useTableQuery 인스턴스는 양방향 변경 및 초기화 시 상호 오염 없이 독립 상태를 유지하고 공유 초기 상수를 변이하지 않는다', () => {
    const first = renderHook(() =>
      useTableQuery({
        rows: SAMPLE_ROWS,
        initialFilters: INITIAL_FILTERS,
        defaultSort: DEFAULT_SORT,
        queryConfig: SAMPLE_QUERY_CONFIG,
      }),
    )
    const second = renderHook(() =>
      useTableQuery({
        rows: SAMPLE_ROWS,
        initialFilters: INITIAL_FILTERS,
        defaultSort: DEFAULT_SORT,
        queryConfig: SAMPLE_QUERY_CONFIG,
      }),
    )

    // 1) A 변경 후 B 상태 불변
    act(() => {
      first.result.current.setKeyword('김시험')
      first.result.current.setFilter('city', '서울')
      first.result.current.setSort('age', 'desc')
    })
    expect(second.result.current.keyword).toBe('')
    expect(second.result.current.filters).toEqual(INITIAL_FILTERS)
    expect(second.result.current.sortKey).toBe('id')
    expect(second.result.current.sortDirection).toBe('asc')
    expect(second.result.current.filteredCount).toBe(3)

    // 2) B 변경 후 A 상태 불변
    act(() => {
      second.result.current.setKeyword('이검증')
      second.result.current.setFilter('city', '부산')
      second.result.current.setSort('name', 'asc')
    })
    expect(first.result.current.keyword).toBe('김시험')
    expect(first.result.current.filters.city).toBe('서울')
    expect(first.result.current.sortKey).toBe('age')
    expect(first.result.current.sortDirection).toBe('desc')
    expect(first.result.current.visibleRows.map((r) => r.id)).toEqual([9001])
    expect(second.result.current.visibleRows.map((r) => r.id)).toEqual([9002])

    // 3) A.resetQuery() 후 A만 기본 복원, B 활성 상태·visibleRows 유지
    act(() => {
      first.result.current.resetQuery()
    })
    expect(first.result.current.keyword).toBe('')
    expect(first.result.current.filters).toEqual(INITIAL_FILTERS)
    expect(first.result.current.sortKey).toBe('id')
    expect(first.result.current.sortDirection).toBe('asc')
    expect(first.result.current.filteredCount).toBe(3)
    expect(second.result.current.keyword).toBe('이검증')
    expect(second.result.current.filters.city).toBe('부산')
    expect(second.result.current.sortKey).toBe('name')
    expect(second.result.current.sortDirection).toBe('asc')
    expect(second.result.current.visibleRows.map((r) => r.id)).toEqual([9002])

    // 4) 양방향: A를 다시 활성 상태로 둔 뒤 B.resetQuery() -> B만 복원, A 활성 상태 무영향
    act(() => {
      first.result.current.setKeyword('박합성')
      first.result.current.setFilter('city', '서울')
      first.result.current.setSort('age', 'desc')
    })
    act(() => {
      second.result.current.resetQuery()
    })
    expect(second.result.current.keyword).toBe('')
    expect(second.result.current.filters).toEqual(INITIAL_FILTERS)
    expect(second.result.current.sortKey).toBe('id')
    expect(second.result.current.sortDirection).toBe('asc')
    expect(second.result.current.filteredCount).toBe(3)
    expect(first.result.current.keyword).toBe('박합성')
    expect(first.result.current.filters.city).toBe('서울')
    expect(first.result.current.sortKey).toBe('age')
    expect(first.result.current.sortDirection).toBe('desc')
    expect(first.result.current.visibleRows.map((r) => r.id)).toEqual([9003])

    // 5) 공유 INITIAL_FILTERS 및 DEFAULT_SORT 원본 상수 불변 확인
    expect(INITIAL_FILTERS).toEqual({ city: '', minAge: '', maxAge: '' })
    expect(DEFAULT_SORT).toEqual({ key: 'id', direction: 'asc' })
  })
})
