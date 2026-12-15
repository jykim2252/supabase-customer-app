import { useState } from 'react'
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

// Step 13-D1A: TableQueryBar.jsx는 아직 미생성이므로 직접 import 시
// 구조적 RED (STRUCTURAL_RED_MODULE_NOT_FOUND) 상태가 된다.
import TableQueryBar from '../src/components/common/TableQueryBar'
import CustomerList from '../src/components/CustomerList'
import { useTableQuery } from '../src/hooks/useTableQuery'
import {
  parseFilterNumberInput,
  parseNonNegativeFinitePrice,
} from '../src/utils/tableQueryUtils'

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
 * 객체와 배열을 재귀적으로 동결한다. (RV-13D1P-04 원본 불변성 검증용)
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

const CUSTOMER_SORT_OPTIONS = deepFreeze([
  { value: 'id', label: '기본 ID순' },
  { value: 'name', label: '고객명' },
  { value: 'age', label: '나이' },
  { value: 'created_at', label: '등록 일시' },
])

const ORDER_SORT_OPTIONS = deepFreeze([
  { value: 'id', label: '기본 ID순' },
  { value: 'orderedAt', label: '주문 일시' },
  { value: 'quantity', label: '주문 수량' },
])

/**
 * 실제 CustomerList를 렌더링하고 모의 Supabase 응답을 결정론적으로 주입하는 헬퍼.
 *
 * @param {{
 *   sessionVersion?: number,
 *   getCurrentSessionVersion?: () => number,
 *   disabled?: boolean
 * }} [props]
 */
function renderCustomerList(props = {}) {
  const sessionVersion = props.sessionVersion ?? 1
  const getCurrentSessionVersion =
    props.getCurrentSessionVersion ?? (() => sessionVersion)
  const disabled = props.disabled ?? false

  return render(
    <CustomerList
      sessionVersion={sessionVersion}
      getCurrentSessionVersion={getCurrentSessionVersion}
      disabled={disabled}
    />,
  )
}

/**
 * CustomerList의 "데이터 조회" 버튼을 클릭하고 모의 고객 응답을 완료시킨다.
 *
 * @param {Array<object>} rows
 */
async function fetchCustomersAndResolve(rows) {
  const controller = getController()
  const beforeCount = controller.getPendingSelectRequests('customers_practice').length
  fireEvent.click(screen.getByRole('button', { name: '데이터 조회' }))

  const pending = controller.getPendingSelectRequests('customers_practice')
  expect(pending).toHaveLength(beforeCount + 1)

  await act(async () => {
    pending[pending.length - 1].deferred.resolve({
      data: rows,
      error: null,
    })
  })
}

/**
 * CustomerList의 "데이터 새로고침" 버튼을 클릭하고 모의 응답을 완료시킨다.
 *
 * @param {{ data?: Array<object> | null, error?: object | null }} payload
 */
async function refreshCustomersAndResolve(payload) {
  const controller = getController()
  const beforeCount = controller.getPendingSelectRequests('customers_practice').length
  fireEvent.click(screen.getByRole('button', { name: '데이터 새로고침' }))

  const pending = controller.getPendingSelectRequests('customers_practice')
  expect(pending).toHaveLength(beforeCount + 1)

  await act(async () => {
    pending[pending.length - 1].deferred.resolve(payload)
  })
}

/**
 * 현재 테이블 tbody의 각 행 첫 번째 셀(고객 ID) 텍스트 배열을 반환한다.
 *
 * @returns {string[]}
 */
function getVisibleCustomerIds() {
  const table = screen.getByRole('table')
  const rows = within(table).getAllByRole('row').slice(1)
  return rows.map((row) => within(row).getAllByRole('cell')[0].textContent.trim())
}

/**
 * 공통 가상 고객 픽스처 (실제 개인정보 미사용, 모든 이메일은 @test.invalid).
 */
const SYNTHETIC_CUSTOMERS = deepFreeze([
  {
    id: 101,
    name: '김가나',
    email: 'alpha@test.invalid',
    city: '서울',
    age: 35,
    created_at: '2026-01-12T01:00:00Z',
  },
  {
    id: 102,
    name: 'BananaUser',
    email: 'beta@test.invalid',
    city: '부산',
    age: 9,
    created_at: '2026-01-10T01:00:00Z',
  },
  {
    id: 103,
    name: 'appleUser',
    email: 'gamma@test.invalid',
    city: '서울',
    age: 30,
    created_at: '2026-01-15T01:00:00Z',
  },
  {
    id: 104,
    name: '나다라',
    email: 'delta@test.invalid',
    city: '대구',
    age: 42,
    created_at: '2026-01-11T01:00:00Z',
  },
])

describe('A. TableQueryBar 공통 UI 단위 계약', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('TQB-U-01: 공통 UI 구조, 시맨틱 region, 명시적 label 연결, button type 및 form 부재를 검증한다 [UI-CL-01A, UI-CL-04A, V4-COM-11, A11Y-Q-01]', () => {
    const { container } = render(
      <TableQueryBar
        ariaLabel="고객 검색 및 정렬 조건"
        searchInputId="customer-search-input"
        searchLabel="고객 검색"
        searchPlaceholder="고객명, 이메일, 도시 검색"
        keyword=""
        onKeywordChange={vi.fn()}
        sortKeyId="customer-sort-key"
        sortDirectionId="customer-sort-dir"
        sortKey="id"
        sortDirection="asc"
        sortOptions={CUSTOMER_SORT_OPTIONS}
        onSortChange={vi.fn()}
        totalCount={4}
        filteredCount={4}
        hasActiveQuery={false}
        onReset={vi.fn()}
        disabled={false}
        validationErrors={{}}
      />,
    )

    const region = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    expect(region.tagName).toBe('SECTION')
    expect(region.classList.contains('query-toolbar')).toBe(true)

    const searchInput = screen.getByLabelText('고객 검색')
    expect(searchInput.tagName).toBe('INPUT')
    expect(searchInput.type).toBe('search')
    expect(searchInput.id).toBe('customer-search-input')
    expect(searchInput.placeholder).toBe('고객명, 이메일, 도시 검색')

    const sortKeySelect = screen.getByLabelText('정렬 기준')
    expect(sortKeySelect.tagName).toBe('SELECT')
    expect(sortKeySelect.id).toBe('customer-sort-key')

    const sortDirSelect = screen.getByLabelText('정렬 방향')
    expect(sortDirSelect.tagName).toBe('SELECT')
    expect(sortDirSelect.id).toBe('customer-sort-dir')

    const resetButton = screen.getByRole('button', { name: '검색 조건 초기화' })
    expect(resetButton.type).toBe('button')

    // 불필요한 form 제출 동작 방지를 위해 form 태그를 사용하지 않는다.
    expect(container.querySelector('form')).toBeNull()
  })

  it('TQB-U-02: 검색어 입력 시 원시 문자열을 onKeywordChange로 전달하고 외부 I/O를 발생시키지 않는다 [UI-CL-01A, V4-CUS-01, V4-COM-03, V4-COM-04, V4-COM-05]', () => {
    const onKeywordChange = vi.fn()
    const storageSetSpy = vi.spyOn(Storage.prototype, 'setItem')

    render(
      <TableQueryBar
        ariaLabel="고객 검색 및 정렬 조건"
        searchInputId="customer-search-input"
        searchLabel="고객 검색"
        keyword=""
        onKeywordChange={onKeywordChange}
        sortKey="id"
        sortDirection="asc"
        sortOptions={CUSTOMER_SORT_OPTIONS}
        onSortChange={vi.fn()}
        totalCount={4}
        filteredCount={4}
        hasActiveQuery={false}
        onReset={vi.fn()}
      />,
    )

    const searchInput = screen.getByLabelText('고객 검색')
    fireEvent.change(searchInput, { target: { value: '  홍길동  ' } })
    fireEvent.change(searchInput, { target: { value: 'SEOUL' } })

    expect(onKeywordChange).toHaveBeenNthCalledWith(1, '  홍길동  ')
    expect(onKeywordChange).toHaveBeenNthCalledWith(2, 'SEOUL')
    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(storageSetSpy).not.toHaveBeenCalled()
  })

  it('TQB-U-03: 정렬 기준 및 방향 변경 시 현재 짝 값을 함께 onSortChange로 전달하고 ORDER_SORT_OPTIONS 일치 및 calculatedAmount 미노출을 검증한다 [RV-13D1P-01, UI-CL-01B, UI-CL-05A, UI-CL-05B, V4-ORD-03A, ORD-Q-07]', () => {
    const onSortChangeSpy = vi.fn()

    function ControlledSortHarness() {
      const [sortKey, setSortKey] = useState('orderedAt')
      const [sortDirection, setSortDirection] = useState('desc')

      const handleSortChange = (nextKey, nextDir) => {
        onSortChangeSpy(nextKey, nextDir)
        setSortKey(nextKey)
        setSortDirection(nextDir)
      }

      return (
        <TableQueryBar
          ariaLabel="주문 검색 및 정렬 조건"
          searchInputId="order-search-input"
          searchLabel="주문 검색"
          keyword=""
          onKeywordChange={vi.fn()}
          sortKey={sortKey}
          sortDirection={sortDirection}
          sortOptions={ORDER_SORT_OPTIONS}
          onSortChange={handleSortChange}
          totalCount={3}
          filteredCount={3}
          hasActiveQuery={true}
          onReset={vi.fn()}
        />
      )
    }

    render(<ControlledSortHarness />)

    const sortKeySelect = screen.getByLabelText('정렬 기준')
    const sortDirSelect = screen.getByLabelText('정렬 방향')

    // 초기값 사전조건 확인 (RV-13D1P-01: ORDER_SORT_OPTIONS에 실제 존재하는 orderedAt/desc)
    expect(sortKeySelect.value).toBe('orderedAt')
    expect(sortDirSelect.value).toBe('desc')

    // 옵션 목록 순서·값 일치 및 유보 키(calculatedAmount) 미노출 확인
    const renderedValues = Array.from(sortKeySelect.options).map((o) => o.value)
    const renderedLabels = Array.from(sortKeySelect.options).map((o) => o.text)
    expect(renderedValues).toEqual(['id', 'orderedAt', 'quantity'])
    expect(renderedLabels).toEqual(['기본 ID순', '주문 일시', '주문 수량'])
    expect(renderedValues).not.toContain('calculatedAmount')

    // 1) 정렬 기준 quantity 변경 -> 현재 방향 desc 함께 전달 + 제어형 리렌더링
    fireEvent.change(sortKeySelect, { target: { value: 'quantity' } })
    expect(onSortChangeSpy).toHaveBeenNthCalledWith(1, 'quantity', 'desc')
    expect(sortKeySelect.value).toBe('quantity')
    expect(sortDirSelect.value).toBe('desc')

    // 2) 정렬 방향 asc 변경 -> 갱신된 키 quantity 함께 전달
    fireEvent.change(sortDirSelect, { target: { value: 'asc' } })
    expect(onSortChangeSpy).toHaveBeenNthCalledWith(2, 'quantity', 'asc')
    expect(sortKeySelect.value).toBe('quantity')
    expect(sortDirSelect.value).toBe('asc')
  })

  it('TQB-U-04: hasActiveQuery에 따른 초기화 버튼 비활성화, 클릭 시 onReset 호출·검색 입력 포커스 복귀 및 Escape 커스텀 전체 초기화 미실행을 검증한다 [UI-CL-01C, UI-CL-04A, UI-CL-04B, V4-CUS-06, CUS-Q-07]', () => {
    const onReset = vi.fn()
    const baseProps = {
      ariaLabel: '고객 검색 및 정렬 조건',
      searchInputId: 'customer-search-input',
      searchLabel: '고객 검색',
      keyword: '',
      onKeywordChange: vi.fn(),
      sortKey: 'id',
      sortDirection: 'asc',
      sortOptions: CUSTOMER_SORT_OPTIONS,
      onSortChange: vi.fn(),
      totalCount: 4,
      filteredCount: 4,
      onReset,
      disabled: false,
      validationErrors: {},
    }

    const { rerender } = render(
      <TableQueryBar {...baseProps} hasActiveQuery={false} />,
    )

    const resetButton = screen.getByRole('button', { name: '검색 조건 초기화' })
    expect(resetButton.disabled).toBe(true)
    expect(resetButton.matches(':disabled')).toBe(true)

    fireEvent.click(resetButton)
    expect(onReset).toHaveBeenCalledTimes(0)

    // 활성 상태로 리렌더링 후 Escape 키 입력 -> 커스텀 전체 초기화 미호출
    rerender(
      <TableQueryBar {...baseProps} keyword="김가나" hasActiveQuery={true} />,
    )
    expect(resetButton.disabled).toBe(false)

    const searchInput = screen.getByLabelText('고객 검색')
    fireEvent.keyDown(screen.getByRole('region'), { key: 'Escape' })
    expect(onReset).toHaveBeenCalledTimes(0)

    // 초기화 버튼 클릭 -> onReset 1회 호출 + 검색 입력창으로 포커스 복귀
    resetButton.focus()
    fireEvent.click(resetButton)
    expect(onReset).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(searchInput)
  })

  it('TQB-U-05: role=status 영역에서 정상 건수, 필터 0건 및 필터 입력 오류 건수 문구를 정확히 구분 표시한다 [RV-13D1P-06, UI-CL-01C, UI-CL-03, V4-CUS-05, V4-COM-09]', () => {
    const baseProps = {
      ariaLabel: '상품 검색 및 정렬 조건',
      searchInputId: 'product-search-input',
      searchLabel: '상품명 검색',
      keyword: '',
      onKeywordChange: vi.fn(),
      sortKey: 'id',
      sortDirection: 'asc',
      sortOptions: CUSTOMER_SORT_OPTIONS,
      onSortChange: vi.fn(),
      totalCount: 10,
      hasActiveQuery: true,
      onReset: vi.fn(),
      disabled: false,
    }

    const { rerender } = render(
      <TableQueryBar {...baseProps} filteredCount={4} validationErrors={{}} />,
    )

    const status = screen.getByRole('status')
    expect(status.getAttribute('aria-live')).toBe('polite')
    expect(status.textContent).toContain('전체 10건 중 4건 표시')

    // 정상 필터 0건
    rerender(
      <TableQueryBar {...baseProps} filteredCount={0} validationErrors={{}} />,
    )
    expect(status.textContent).toContain('전체 10건 중 0건 표시')

    // 필터 입력 오류 시 승인된 전용 건수 문구로 구분
    rerender(
      <TableQueryBar
        {...baseProps}
        filteredCount={0}
        validationErrors={{ minPrice: '최소 가격은 0 이상이어야 합니다.' }}
      />,
    )
    expect(status.textContent).toContain(
      '전체 10건 (필터 입력 오류 확인 필요)',
    )
    expect(status.textContent).not.toContain('전체 10건 중 0건 표시')
  })

  it('TQB-U-06A: 복수 필터 입력 오류를 단일 role=alert 영역의 ul/li 목록으로 원문·순서 보존 표시하고 공백/비문자열 오류는 무시한다 [RV-13D1P-06, UI-CL-03, V4-PRD-02, V4-ORD-02]', () => {
    const firstMsg = '최소 가격은 0 이상의 숫자여야 합니다.'
    const secondMsg = '최소 가격은 최대 가격보다 클 수 없습니다.'

    render(
      <TableQueryBar
        ariaLabel="상품 검색 및 정렬 조건"
        searchInputId="product-search-input"
        searchLabel="상품명 검색"
        keyword=""
        onKeywordChange={vi.fn()}
        sortKey="id"
        sortDirection="asc"
        sortOptions={CUSTOMER_SORT_OPTIONS}
        onSortChange={vi.fn()}
        totalCount={8}
        filteredCount={0}
        hasActiveQuery={true}
        onReset={vi.fn()}
        validationErrors={{
          minPrice: firstMsg,
          priceRange: secondMsg,
          blankOnly: '   ',
          nonStringVal: 12345,
        }}
      />,
    )

    const alerts = screen.getAllByRole('alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0].getAttribute('aria-live')).toBe('assertive')

    const items = within(alerts[0]).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0].textContent).toBe(firstMsg)
    expect(items[1].textContent).toBe(secondMsg)

    const status = screen.getByRole('status')
    expect(status.textContent).toContain(
      '전체 8건 (필터 입력 오류 확인 필요)',
    )
  })

  it('TQB-U-06B: children 슬롯 내 개별 필드의 aria-invalid, ${fieldId}-error 및 기존 힌트 ID 다중 aria-describedby 연결이 보존되고 alert 중복이 없음을 검증한다 [RV-13D1P-06, UI-CL-03, A11Y-Q-01]', () => {
    // 본 시험은 공통 UI(TableQueryBar)의 children 보존·전달 계약만 검증한다.
    // 실제 ProductList/OrderList의 업무 오류 연결 적합성은 후속 Step 13-E1/F1 통합 시험에서 검증한다.
    const dateErrorMsg = '주문 시작일은 YYYY-MM-DD 형식으로 입력해 주세요.'

    render(
      <TableQueryBar
        ariaLabel="주문 검색 및 정렬 조건"
        searchInputId="order-search-input"
        searchLabel="주문 검색"
        keyword=""
        onKeywordChange={vi.fn()}
        sortKey="id"
        sortDirection="asc"
        sortOptions={ORDER_SORT_OPTIONS}
        onSortChange={vi.fn()}
        totalCount={5}
        filteredCount={0}
        hasActiveQuery={true}
        onReset={vi.fn()}
        validationErrors={{ startDate: dateErrorMsg }}
      >
        <div className="query-field">
          <label htmlFor="order-start-date">주문 시작일</label>
          <input
            id="order-start-date"
            type="text"
            value="2026/01/01"
            onChange={vi.fn()}
            aria-invalid="true"
            aria-describedby="order-date-hint order-start-date-error"
          />
          <span id="order-date-hint">형식: YYYY-MM-DD (KST 기준)</span>
          <span id="order-start-date-error">{dateErrorMsg}</span>
        </div>
      </TableQueryBar>,
    )

    const startInput = screen.getByLabelText('주문 시작일')
    expect(startInput.getAttribute('aria-invalid')).toBe('true')
    expect(startInput.getAttribute('aria-describedby')).toBe(
      'order-date-hint order-start-date-error',
    )
    expect(document.getElementById('order-date-hint')).not.toBeNull()
    expect(document.getElementById('order-start-date-error')?.textContent).toBe(
      dateErrorMsg,
    )

    // 개별 필드 오류에는 추가 role="alert"를 두지 않고 요약 컨테이너 1개만 유지
    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })

  it('TQB-U-07: children 슬롯 중첩 필터 컨트롤 렌더링 및 disabled=true 시 fieldset disabled 전파를 검증한다 [RV-13D1P-05, UI-CL-02, V4-CUS-02, V4-CUS-03, V4-COM-11]', () => {
    // @testing-library/user-event 미설치 환경(package.json 확인 완료)이므로
    // 본 단위 시험은 HTML fieldset disabled 전파(matches(':disabled'))를 검증하며,
    // 실제 브라우저 포인터/키보드 차단 확인은 Step 13-H로 구분한다.
    const childSelectChange = vi.fn()
    const childInputChange = vi.fn()
    const childButtonClick = vi.fn()

    const renderWithDisabled = (isDisabled) => (
      <TableQueryBar
        ariaLabel="고객 검색 및 정렬 조건"
        searchInputId="customer-search-input"
        searchLabel="고객 검색"
        keyword=""
        onKeywordChange={vi.fn()}
        sortKey="id"
        sortDirection="asc"
        sortOptions={CUSTOMER_SORT_OPTIONS}
        onSortChange={vi.fn()}
        totalCount={4}
        filteredCount={4}
        hasActiveQuery={false}
        onReset={vi.fn()}
        disabled={isDisabled}
      >
        <div className="query-field">
          <label htmlFor="slot-city">지역 슬롯</label>
          <select id="slot-city" value="" onChange={childSelectChange}>
            <option value="">전체</option>
            <option value="서울">서울</option>
          </select>
        </div>
        <div className="query-field">
          <label htmlFor="slot-note">보조 입력</label>
          <input id="slot-note" type="text" value="" onChange={childInputChange} />
        </div>
        <button type="button" onClick={childButtonClick}>
          보조 동작
        </button>
      </TableQueryBar>
    )

    const { container, rerender } = render(renderWithDisabled(false))
    const fieldset = container.querySelector('fieldset')
    expect(fieldset).not.toBeNull()
    expect(fieldset.disabled).toBe(false)

    const slotCity = screen.getByLabelText('지역 슬롯')
    const slotNote = screen.getByLabelText('보조 입력')
    const slotBtn = screen.getByRole('button', { name: '보조 동작' })
    expect(slotCity.matches(':disabled')).toBe(false)
    expect(slotNote.matches(':disabled')).toBe(false)
    expect(slotBtn.matches(':disabled')).toBe(false)

    rerender(renderWithDisabled(true))
    expect(fieldset.disabled).toBe(true)
    expect(slotCity.matches(':disabled')).toBe(true)
    expect(slotNote.matches(':disabled')).toBe(true)
    expect(slotBtn.matches(':disabled')).toBe(true)
  })

  it('TQB-U-08: Auth Busy/재조회 loading 등 disabled=true 시 모든 툴바 컨트롤 비활성화 및 콜백 차단을 검증한다 [RV-13D1P-05, UI-CL-02, V4-COM-11, SEC-Q-05A]', () => {
    const onKeywordChange = vi.fn()
    const onSortChange = vi.fn()
    const onReset = vi.fn()

    const { container } = render(
      <TableQueryBar
        ariaLabel="고객 검색 및 정렬 조건"
        searchInputId="customer-search-input"
        searchLabel="고객 검색"
        keyword="김가나"
        onKeywordChange={onKeywordChange}
        sortKey="name"
        sortDirection="desc"
        sortOptions={CUSTOMER_SORT_OPTIONS}
        onSortChange={onSortChange}
        totalCount={4}
        filteredCount={1}
        hasActiveQuery={true}
        onReset={onReset}
        disabled={true}
      />,
    )

    const fieldset = container.querySelector('fieldset')
    const searchInput = screen.getByLabelText('고객 검색')
    const sortKeySelect = screen.getByLabelText('정렬 기준')
    const sortDirSelect = screen.getByLabelText('정렬 방향')
    const resetButton = screen.getByRole('button', { name: '검색 조건 초기화' })

    expect(fieldset?.disabled).toBe(true)
    expect(searchInput.matches(':disabled')).toBe(true)
    expect(sortKeySelect.matches(':disabled')).toBe(true)
    expect(sortDirSelect.matches(':disabled')).toBe(true)
    expect(resetButton.matches(':disabled')).toBe(true)

    // RV-13D1P-05: fireEvent는 jsdom에서 disabled 요소에 이벤트를 강제 발행할 수 있으므로,
    // DOM disabled 상태 검증과 함께 컴포넌트 내부 핸들러 가드 차단(콜백 0회)을 병행 검증한다.
    fireEvent.change(searchInput, { target: { value: '변경시도' } })
    fireEvent.change(sortKeySelect, { target: { value: 'age' } })
    fireEvent.change(sortDirSelect, { target: { value: 'asc' } })
    fireEvent.click(resetButton)

    expect(onKeywordChange).toHaveBeenCalledTimes(0)
    expect(onSortChange).toHaveBeenCalledTimes(0)
    expect(onReset).toHaveBeenCalledTimes(0)
  })
})

describe('B. TableQueryBar와 실제 Hook/CustomerList 연계 계약', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('TQB-U-09: 실제 CustomerList와 Deferred Promise로 idle/최초 loading/success/필터 0건/재조회 loading(표시 유지+비활성)/Auth Busy/API error/원본 empty 상태를 검증한다 [RV-13D1P-02, UI-CL-02, CUS-Q-06, NET-Q-03]', async () => {
    // RV-13D1P-02: 하네스 자체 조건 재구현 없이 실제 CustomerList의 상태 전이를 직접 검증한다.
    // 고객 페이지에 없는 가격/날짜 validation error 상태는 TQB-U-06A/B, TQB-U-11 및 후속 E1/F1에서 검증한다.
    const controller = getController()
    const { rerender } = renderCustomerList({ disabled: false })

    // 1. 최초 idle -> 툴바 미렌더링
    expect(
      screen.queryByRole('region', { name: '고객 검색 및 정렬 조건' }),
    ).toBeNull()

    // 2. 최초 loading (Deferred 대기) -> 툴바 미렌더링
    fireEvent.click(screen.getByRole('button', { name: '데이터 조회' }))
    const req1 = controller.getPendingSelectRequests('customers_practice')
    expect(req1).toHaveLength(1)
    expect(
      screen.queryByRole('region', { name: '고객 검색 및 정렬 조건' }),
    ).toBeNull()

    // 3. success -> 툴바 활성 렌더링
    await act(async () => {
      req1[0].deferred.resolve({ data: SYNTHETIC_CUSTOMERS, error: null })
    })
    const toolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    expect(toolbar).not.toBeNull()
    expect(
      within(toolbar).getByLabelText('고객 검색').matches(':disabled'),
    ).toBe(false)

    // 4. 필터 결과 0건 -> 툴바 활성 유지 + 필터 0건 안내
    // RV-13D1A-06: 검색어를 입력해 hasActiveQuery=true로 만들어 초기화 버튼까지 활성 상태 사전조건을 확보한다.
    fireEvent.change(within(toolbar).getByLabelText('고객 검색'), {
      target: { value: '존재하지않는고객명' },
    })
    const activeToolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    expect(
      within(activeToolbar).getByRole('status').textContent,
    ).toContain('전체 4건 중 0건 표시')

    // 활성 상태 사전조건: 6개 컨트롤(초기화 버튼 포함) 모두 활성 확인
    expect(within(activeToolbar).getByLabelText('고객 검색').matches(':disabled')).toBe(false)
    expect(within(activeToolbar).getByLabelText('지역 필터').matches(':disabled')).toBe(false)
    expect(within(activeToolbar).getByLabelText('연령 필터').matches(':disabled')).toBe(false)
    expect(within(activeToolbar).getByLabelText('정렬 기준').matches(':disabled')).toBe(false)
    expect(within(activeToolbar).getByLabelText('정렬 방향').matches(':disabled')).toBe(false)
    expect(
      within(activeToolbar).getByRole('button', { name: '검색 조건 초기화' })
        .matches(':disabled'),
    ).toBe(false)

    // 5. 기존 조회 성공 후 재조회 loading (Deferred 대기) -> 툴바 표시 유지 + 6개 컨트롤 전수 disabled
    fireEvent.click(screen.getByRole('button', { name: '데이터 새로고침' }))
    const req2 = controller.getPendingSelectRequests('customers_practice')
    expect(req2).toHaveLength(2)
    const toolbarDuringRefresh = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    expect(
      within(toolbarDuringRefresh).getByLabelText('고객 검색').matches(':disabled'),
    ).toBe(true)
    expect(
      within(toolbarDuringRefresh).getByLabelText('지역 필터').matches(':disabled'),
    ).toBe(true)
    expect(
      within(toolbarDuringRefresh).getByLabelText('연령 필터').matches(':disabled'),
    ).toBe(true)
    expect(
      within(toolbarDuringRefresh).getByLabelText('정렬 기준').matches(':disabled'),
    ).toBe(true)
    expect(
      within(toolbarDuringRefresh).getByLabelText('정렬 방향').matches(':disabled'),
    ).toBe(true)
    expect(
      within(toolbarDuringRefresh).getByRole('button', { name: '검색 조건 초기화' })
        .matches(':disabled'),
    ).toBe(true)

    // 재조회 완료 -> 기존 검색 조건 보존 및 6개 컨트롤 전수 활성 복원
    await act(async () => {
      req2[1].deferred.resolve({ data: SYNTHETIC_CUSTOMERS, error: null })
    })
    const toolbarAfterRefresh = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    expect(within(toolbarAfterRefresh).getByLabelText('고객 검색').value).toBe(
      '존재하지않는고객명',
    )
    expect(within(toolbarAfterRefresh).getByLabelText('고객 검색').matches(':disabled')).toBe(false)
    expect(within(toolbarAfterRefresh).getByLabelText('지역 필터').matches(':disabled')).toBe(false)
    expect(within(toolbarAfterRefresh).getByLabelText('연령 필터').matches(':disabled')).toBe(false)
    expect(within(toolbarAfterRefresh).getByLabelText('정렬 기준').matches(':disabled')).toBe(false)
    expect(within(toolbarAfterRefresh).getByLabelText('정렬 방향').matches(':disabled')).toBe(false)
    expect(
      within(toolbarAfterRefresh).getByRole('button', { name: '검색 조건 초기화' })
        .matches(':disabled'),
    ).toBe(false)

    // 6. Auth Busy (disabled=true) -> 툴바 표시 유지 + 6개 컨트롤 전수 disabled
    rerender(
      <CustomerList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={true}
      />,
    )
    const toolbarDuringBusy = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    expect(within(toolbarDuringBusy).getByLabelText('고객 검색').matches(':disabled')).toBe(true)
    expect(within(toolbarDuringBusy).getByLabelText('지역 필터').matches(':disabled')).toBe(true)
    expect(within(toolbarDuringBusy).getByLabelText('연령 필터').matches(':disabled')).toBe(true)
    expect(within(toolbarDuringBusy).getByLabelText('정렬 기준').matches(':disabled')).toBe(true)
    expect(within(toolbarDuringBusy).getByLabelText('정렬 방향').matches(':disabled')).toBe(true)
    expect(
      within(toolbarDuringBusy).getByRole('button', { name: '검색 조건 초기화' })
        .matches(':disabled'),
    ).toBe(true)

    // Auth Busy 해제 -> 검색 조건 보존 및 6개 컨트롤 전수 활성 복원 확인 후 7. API error -> 툴바 미렌더링
    rerender(
      <CustomerList
        sessionVersion={1}
        getCurrentSessionVersion={() => 1}
        disabled={false}
      />,
    )
    const toolbarAfterBusy = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    expect(within(toolbarAfterBusy).getByLabelText('고객 검색').value).toBe(
      '존재하지않는고객명',
    )
    expect(within(toolbarAfterBusy).getByLabelText('고객 검색').matches(':disabled')).toBe(false)
    expect(within(toolbarAfterBusy).getByLabelText('지역 필터').matches(':disabled')).toBe(false)
    expect(within(toolbarAfterBusy).getByLabelText('연령 필터').matches(':disabled')).toBe(false)
    expect(within(toolbarAfterBusy).getByLabelText('정렬 기준').matches(':disabled')).toBe(false)
    expect(within(toolbarAfterBusy).getByLabelText('정렬 방향').matches(':disabled')).toBe(false)
    expect(
      within(toolbarAfterBusy).getByRole('button', { name: '검색 조건 초기화' })
        .matches(':disabled'),
    ).toBe(false)
    await refreshCustomersAndResolve({
      data: null,
      error: { message: '모의 조회 오류', status: 500, code: 'PGRST500' },
    })
    expect(
      screen.queryByRole('region', { name: '고객 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('모의 조회 오류')

    // 8. 원본 0건 (empty) -> 툴바 미렌더링 + 기존 V3.0 빈 응답 문구 보존
    await refreshCustomersAndResolve({ data: [], error: null })
    expect(
      screen.queryByRole('region', { name: '고객 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(
      screen.getByText('조회된 고객 데이터가 없습니다. (0건)'),
    ).not.toBeNull()
  })

  it('TQB-U-10: 실제 CustomerList에서 .api-meta-bar -> .query-toolbar -> .table-scroll DOM 순서, 외부 배치 및 기존 V3.0 문구 보존을 검증한다 [RV-13D1P-03, UI-CL-02, A11Y-Q-02, AF-13BR-03]', async () => {
    const { container } = renderCustomerList()
    await fetchCustomersAndResolve(MOCK_FIXTURES.customers)

    const metaBar = container.querySelector('.api-meta-bar')
    const toolbar = container.querySelector('.query-toolbar')
    const tableScroll = container.querySelector('.table-scroll')

    expect(metaBar).not.toBeNull()
    expect(toolbar).not.toBeNull()
    expect(tableScroll).not.toBeNull()

    // .query-toolbar가 .table-scroll 내부 자손이 아님을 확인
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

    // 기존 .api-meta-bar 조회 건수 문구 보존
    expect(metaBar.textContent).toContain('조회 건수:')
    expect(metaBar.textContent).toContain('2건')

    // 원본 0건 응답 시 기존 빈 응답 문구 보존 및 툴바 미노출
    await refreshCustomersAndResolve({ data: [], error: null })
    expect(container.querySelector('.query-toolbar')).toBeNull()
    expect(
      screen.getByText('조회된 고객 데이터가 없습니다. (0건)'),
    ).not.toBeNull()
  })

  it('TQB-U-11: 동결된 실제 useTableQuery + 정적 sortConfig + TableQueryBar 연계 시 오류/초기화 전 구간 상태 일치와 원본·중첩 객체 깊은 불변성을 검증한다 [RV-13D1P-04, UI-CL-01, UI-CL-03, UI-CL-05, DCR-13C2-02]', () => {
    const STATIC_SORT_CONFIG = deepFreeze({
      title: { type: 'text' },
      price: {
        type: 'number',
        getValue: (row) => parseNonNegativeFinitePrice(row.price),
      },
    })
    const STATIC_SORT_OPTIONS = deepFreeze([
      { value: 'id', label: '기본 ID순' },
      { value: 'title', label: '품목명' },
      { value: 'price', label: '가격' },
    ])
    const STATIC_INITIAL_FILTERS = deepFreeze({ minPrice: '' })

    const frozenRows = deepFreeze([
      { id: 30, title: '가나다', price: 20000, meta: { tag: 'A', level: 1 } },
      { id: 10, title: '다라마', price: 5000, meta: { tag: 'B', level: 2 } },
      { id: 20, title: '나다라', price: 12000, meta: { tag: 'C', level: 3 } },
    ])
    // RV-13D1P-04: 시험 전 원본 배열 및 중첩 객체의 깊은 복사 스냅샷 확보
    const beforeSnapshot = cloneSnapshot(frozenRows)
    const beforeIds = frozenRows.map((r) => r.id)

    const QUERY_CONFIG = Object.freeze({
      searchFields: Object.freeze(['title']),
      sortConfig: STATIC_SORT_CONFIG,
      validateFilters: (filters) => {
        const errors = {}
        const parsed = parseFilterNumberInput(filters.minPrice, {
          allowNegative: false,
          allowDecimal: true,
          maxSafeOnly: false,
        })
        if (parsed.status === 'invalid') {
          errors.minPrice = '최소 가격은 0 이상의 숫자여야 합니다.'
        }
        return errors
      },
      buildPredicates: (filters) => {
        const parsed = parseFilterNumberInput(filters.minPrice, {
          allowNegative: false,
          allowDecimal: true,
          maxSafeOnly: false,
        })
        if (parsed.status !== 'valid') {
          return []
        }
        return [
          (row) => {
            const p = parseNonNegativeFinitePrice(row.price)
            return p !== null && p >= parsed.value
          },
        ]
      },
    })

    let latestHookState = null

    function HookConnectedHarness() {
      const query = useTableQuery({
        rows: frozenRows,
        initialFilters: STATIC_INITIAL_FILTERS,
        defaultSort: { key: 'id', direction: 'asc' },
        queryConfig: QUERY_CONFIG,
      })
      latestHookState = query

      return (
        <div>
          <TableQueryBar
            ariaLabel="연계 검증 검색 및 정렬 조건"
            searchInputId="linked-search-input"
            searchLabel="항목 검색"
            keyword={query.keyword}
            onKeywordChange={query.setKeyword}
            sortKey={query.sortKey}
            sortDirection={query.sortDirection}
            sortOptions={STATIC_SORT_OPTIONS}
            onSortChange={query.setSort}
            totalCount={query.totalCount}
            filteredCount={query.filteredCount}
            hasActiveQuery={query.hasActiveQuery}
            onReset={query.resetQuery}
            validationErrors={query.validationErrors}
          >
            <div className="query-field">
              <label htmlFor="linked-min-price">최소 가격</label>
              <input
                id="linked-min-price"
                type="text"
                value={query.filters.minPrice}
                onChange={(e) => query.setFilter('minPrice', e.target.value)}
                aria-invalid={
                  Boolean(query.validationErrors.minPrice) || undefined
                }
              />
            </div>
          </TableQueryBar>
          {/* RV-13D1A-01: output의 암묵적 status 역할 중복을 방지하기 위해 div를 사용한다. */}
          <div data-testid="linked-visible-ids">
            {query.visibleRows.map((r) => r.id).join(',')}
          </div>
        </div>
      )
    }

    render(<HookConnectedHarness />)

    const linkedRegion = screen.getByRole('region', {
      name: '연계 검증 검색 및 정렬 조건',
    })

    // 초기 상태: id 오름차순(10, 20, 30)
    expect(screen.getByTestId('linked-visible-ids').textContent).toBe(
      '10,20,30',
    )
    expect(within(linkedRegion).getByRole('status').textContent).toContain(
      '전체 3건 중 3건 표시',
    )

    // RV-13D1A-02: 실제 Hook 검색어 연계 검증 (가나다 -> ID 30, 1건 표시 -> 제거 시 전체 복원)
    fireEvent.change(within(linkedRegion).getByLabelText('항목 검색'), {
      target: { value: '가나다' },
    })
    expect(latestHookState.keyword).toBe('가나다')
    expect(screen.getByTestId('linked-visible-ids').textContent).toBe('30')
    expect(within(linkedRegion).getByRole('status').textContent).toContain(
      '전체 3건 중 1건 표시',
    )

    fireEvent.change(within(linkedRegion).getByLabelText('항목 검색'), {
      target: { value: '' },
    })
    expect(latestHookState.keyword).toBe('')
    expect(screen.getByTestId('linked-visible-ids').textContent).toBe(
      '10,20,30',
    )

    // 필터 + 정렬
    fireEvent.change(within(linkedRegion).getByLabelText('최소 가격'), {
      target: { value: '10000' },
    })
    fireEvent.change(within(linkedRegion).getByLabelText('정렬 기준'), {
      target: { value: 'price' },
    })
    fireEvent.change(within(linkedRegion).getByLabelText('정렬 방향'), {
      target: { value: 'desc' },
    })
    expect(screen.getByTestId('linked-visible-ids').textContent).toBe('30,20')
    expect(within(linkedRegion).getByRole('status').textContent).toContain(
      '전체 3건 중 2건 표시',
    )

    // 필터 입력 오류 유도 -> Hook과 UI 계약 동시 일치
    fireEvent.change(within(linkedRegion).getByLabelText('최소 가격'), {
      target: { value: '-500' },
    })
    expect(latestHookState.hasValidationError).toBe(true)
    expect(latestHookState.isFilterEmpty).toBe(false)
    expect(latestHookState.visibleRows).toEqual([])
    expect(latestHookState.filteredCount).toBe(0)
    expect(within(linkedRegion).getByRole('status').textContent).toContain(
      '전체 3건 (필터 입력 오류 확인 필요)',
    )
    expect(within(linkedRegion).getByRole('alert').textContent).toContain(
      '최소 가격은 0 이상의 숫자여야 합니다.',
    )

    // 초기화 -> id/asc 복원 + 포커스 복귀
    const resetButton = within(linkedRegion).getByRole('button', {
      name: '검색 조건 초기화',
    })
    fireEvent.click(resetButton)
    expect(latestHookState.sortKey).toBe('id')
    expect(latestHookState.sortDirection).toBe('asc')
    expect(latestHookState.hasActiveQuery).toBe(false)
    expect(screen.getByTestId('linked-visible-ids').textContent).toBe(
      '10,20,30',
    )
    expect(document.activeElement).toBe(
      within(linkedRegion).getByLabelText('항목 검색'),
    )

    // RV-13D1P-04: 원본 배열 값, 원본 행 ID 순서, 개별 행 객체 및 중첩 객체 깊은 동등성 검증
    expect(frozenRows).toEqual(beforeSnapshot)
    expect(frozenRows.map((r) => r.id)).toEqual(beforeIds)
    for (let i = 0; i < beforeSnapshot.length; i += 1) {
      expect(frozenRows[i]).toEqual(beforeSnapshot[i])
      expect(frozenRows[i].meta).toEqual(beforeSnapshot[i].meta)
    }
  })
})

describe('C. CustomerList 실제 통합 계약', () => {
  beforeEach(() => {
    getController().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('CUS-Q-01: 이름·이메일·도시 부분 검색(공백·대소문자·한글 NFC) 및 null 필드 안전 처리를 검증한다 [V4-CUS-01]', async () => {
    const rows = [
      ...SYNTHETIC_CUSTOMERS,
      {
        id: 105,
        name: null,
        email: null,
        city: null,
        age: null,
        created_at: null,
      },
    ]

    renderCustomerList()
    await fetchCustomersAndResolve(rows)

    const searchInput = screen.getByLabelText('고객 검색')

    // 이름 검색 (앞뒤 공백 + 한글)
    fireEvent.change(searchInput, { target: { value: '  김가나  ' } })
    expect(getVisibleCustomerIds()).toEqual(['101'])

    // RV-13D1A-04: 한글 NFD 분해 검색어와 NFC 원본의 코드 단위 차이를 확인하고 NFC 정규화 일치 검증
    const nfcName = '김가나'
    const nfdName = nfcName.normalize('NFD')
    expect(nfdName).not.toBe(nfcName)
    expect(nfdName.length).toBeGreaterThan(nfcName.length)
    fireEvent.change(searchInput, { target: { value: nfdName } })
    expect(getVisibleCustomerIds()).toEqual(['101'])

    // 이메일 검색 (영문 대소문자 혼용)
    fireEvent.change(searchInput, { target: { value: '  BETA@TEST.INVALID ' } })
    expect(getVisibleCustomerIds()).toEqual(['102'])

    // 도시 검색 (복수 일치)
    fireEvent.change(searchInput, { target: { value: '서울' } })
    expect(getVisibleCustomerIds()).toEqual(['101', '103'])

    // 공백 전용 입력 -> 전체 복원 (null 행 포함 예외 0건)
    fireEvent.change(searchInput, { target: { value: '   ' } })
    expect(getVisibleCustomerIds()).toEqual(['101', '102', '103', '104', '105'])
  })

  it('CUS-Q-02: 고객 지역 동적 드롭다운 필터(normalizeOptionValue 일치) 및 전체 복귀를 검증한다 [V4-CUS-02]', async () => {
    // RV-13D1A-05: normalizeOptionValue(NFC+trim, 대소문자 보존) 및 extractDistinctSortedOptions(중복 제거+en Collator+code-unit 2차 정렬) 계약 검증
    const cityCustomers = [
      { id: 101, name: '서울기본', email: 'c1@test.invalid', city: '서울', age: 35, created_at: '2026-01-10T00:00:00Z' },
      { id: 102, name: '서울공백', email: 'c2@test.invalid', city: '  서울  ', age: 28, created_at: '2026-01-11T00:00:00Z' },
      { id: 103, name: '영문대문자', email: 'c3@test.invalid', city: 'SEOUL', age: 30, created_at: '2026-01-12T00:00:00Z' },
      { id: 104, name: '영문혼합', email: 'c4@test.invalid', city: 'Seoul', age: 40, created_at: '2026-01-13T00:00:00Z' },
      { id: 105, name: '부산고객', email: 'c5@test.invalid', city: '부산', age: 25, created_at: '2026-01-14T00:00:00Z' },
      { id: 106, name: '지역누락', email: 'c6@test.invalid', city: null, age: 22, created_at: '2026-01-15T00:00:00Z' },
      { id: 107, name: '지역공백', email: 'c7@test.invalid', city: '   ', age: 23, created_at: '2026-01-16T00:00:00Z' },
    ]

    renderCustomerList()
    await fetchCustomersAndResolve(cityCustomers)

    const citySelect = screen.getByLabelText('지역 필터')
    expect(citySelect.value).toBe('')

    // 옵션 목록: 전체('') + 중복 제거·정렬된 고유 옵션(SEOUL, Seoul, 부산, 서울); null/공백 제외
    const optionValues = Array.from(citySelect.options).map((o) => o.value)
    expect(optionValues).toEqual(['', 'SEOUL', 'Seoul', '부산', '서울'])

    // '서울' 선택 시 공백 포함 '  서울  '(102)까지 normalizeOptionValue로 일치
    fireEvent.change(citySelect, { target: { value: '서울' } })
    expect(getVisibleCustomerIds()).toEqual(['101', '102'])

    // 대소문자 보존 확인: 'SEOUL' 선택 시 'Seoul'(104)과 오병합되지 않음
    fireEvent.change(citySelect, { target: { value: 'SEOUL' } })
    expect(getVisibleCustomerIds()).toEqual(['103'])

    // 전체 복원
    fireEvent.change(citySelect, { target: { value: '' } })
    expect(getVisibleCustomerIds()).toEqual([
      '101',
      '102',
      '103',
      '104',
      '105',
      '106',
      '107',
    ])
  })

  it('CUS-Q-03A: 정상 연령 경계값(0,19,20,29,30,39,40,49,50,null)이 7개 연령대 옵션에 정확 분류됨을 검증한다 [V4-CUS-03]', async () => {
    const boundaryCustomers = [
      { id: 1, name: '영세', email: 'a1@test.invalid', city: '서울', age: 0, created_at: '2026-01-01T00:00:00Z' },
      { id: 2, name: '십구세', email: 'a2@test.invalid', city: '서울', age: 19, created_at: '2026-01-01T00:00:00Z' },
      { id: 3, name: '이십세', email: 'a3@test.invalid', city: '서울', age: 20, created_at: '2026-01-01T00:00:00Z' },
      { id: 4, name: '이십구세', email: 'a4@test.invalid', city: '서울', age: 29, created_at: '2026-01-01T00:00:00Z' },
      { id: 5, name: '삼십세', email: 'a5@test.invalid', city: '서울', age: 30, created_at: '2026-01-01T00:00:00Z' },
      { id: 6, name: '삼십구세', email: 'a6@test.invalid', city: '서울', age: 39, created_at: '2026-01-01T00:00:00Z' },
      { id: 7, name: '사십세', email: 'a7@test.invalid', city: '서울', age: 40, created_at: '2026-01-01T00:00:00Z' },
      { id: 8, name: '사십구세', email: 'a8@test.invalid', city: '서울', age: 49, created_at: '2026-01-01T00:00:00Z' },
      { id: 9, name: '오십세', email: 'a9@test.invalid', city: '서울', age: 50, created_at: '2026-01-01T00:00:00Z' },
      { id: 10, name: '누락', email: 'a10@test.invalid', city: '서울', age: null, created_at: '2026-01-01T00:00:00Z' },
    ]

    renderCustomerList()
    await fetchCustomersAndResolve(boundaryCustomers)

    const ageSelect = screen.getByLabelText('연령 필터')

    fireEvent.change(ageSelect, { target: { value: 'under20' } })
    expect(getVisibleCustomerIds()).toEqual(['1', '2'])

    fireEvent.change(ageSelect, { target: { value: '20s' } })
    expect(getVisibleCustomerIds()).toEqual(['3', '4'])

    fireEvent.change(ageSelect, { target: { value: '30s' } })
    expect(getVisibleCustomerIds()).toEqual(['5', '6'])

    fireEvent.change(ageSelect, { target: { value: '40s' } })
    expect(getVisibleCustomerIds()).toEqual(['7', '8'])

    fireEvent.change(ageSelect, { target: { value: '50plus' } })
    expect(getVisibleCustomerIds()).toEqual(['9'])

    fireEvent.change(ageSelect, { target: { value: 'unknown' } })
    expect(getVisibleCustomerIds()).toEqual(['10'])

    fireEvent.change(ageSelect, { target: { value: 'all' } })
    expect(getVisibleCustomerIds()).toHaveLength(10)
  })

  it('CUS-Q-03B: 음수(-1)·소수(25.5)·안전 정수 초과 연령이 분류 공백 없이 unknown에 포함되고 나이 정렬 양방향 최하단 배치됨을 검증한다 [V4-CUS-03]', async () => {
    const invalidAgeCustomers = [
      { id: 11, name: '정상십구', email: 'v1@test.invalid', city: '서울', age: 19, created_at: '2026-01-01T00:00:00Z' },
      { id: 12, name: '음수연령', email: 'v2@test.invalid', city: '서울', age: -1, created_at: '2026-01-01T00:00:00Z' },
      { id: 13, name: '소수연령', email: 'v3@test.invalid', city: '서울', age: 25.5, created_at: '2026-01-01T00:00:00Z' },
      { id: 14, name: '초과연령', email: 'v4@test.invalid', city: '서울', age: Number.MAX_SAFE_INTEGER + 10, created_at: '2026-01-01T00:00:00Z' },
      { id: 15, name: '정상이십', email: 'v5@test.invalid', city: '서울', age: 20, created_at: '2026-01-01T00:00:00Z' },
    ]

    renderCustomerList()
    await fetchCustomersAndResolve(invalidAgeCustomers)

    const ageSelect = screen.getByLabelText('연령 필터')
    // 소수(25.5)가 20s에 오분류되지 않음 확인
    fireEvent.change(ageSelect, { target: { value: '20s' } })
    expect(getVisibleCustomerIds()).toEqual(['15'])

    // 음수·소수·비안전 정수 모두 unknown으로 분류
    fireEvent.change(ageSelect, { target: { value: 'unknown' } })
    expect(getVisibleCustomerIds()).toEqual(['12', '13', '14'])

    // 전체 복원 후 나이 오름/내림차순 모두에서 비정상 연령(12,13,14) 최하단 배치
    fireEvent.change(ageSelect, { target: { value: 'all' } })
    const sortKeySelect = screen.getByLabelText('정렬 기준')
    const sortDirSelect = screen.getByLabelText('정렬 방향')

    fireEvent.change(sortKeySelect, { target: { value: 'age' } })
    fireEvent.change(sortDirSelect, { target: { value: 'asc' } })
    expect(getVisibleCustomerIds()).toEqual(['11', '15', '12', '13', '14'])

    fireEvent.change(sortDirSelect, { target: { value: 'desc' } })
    expect(getVisibleCustomerIds()).toEqual(['15', '11', '12', '13', '14'])
  })

  it('CUS-Q-04: 이름(DCR-13C2-01 Collator en), 나이(9<30), 등록일 정렬과 null 최하단·동률 ID 오름차순을 검증한다 [V4-CUS-04, DCR-13C2-01]', async () => {
    const sortCustomers = [
      { id: 205, name: '김가나', email: 's1@test.invalid', city: '서울', age: 30, created_at: '2026-01-10T00:00:00Z' },
      { id: 202, name: '김가나', email: 's2@test.invalid', city: '서울', age: 9, created_at: '2026-01-10T00:00:00Z' },
      { id: 203, name: 'apple', email: 's3@test.invalid', city: '부산', age: null, created_at: '2026-01-15T00:00:00Z' },
      { id: 204, name: null, email: 's4@test.invalid', city: '대전', age: 30, created_at: null },
    ]

    renderCustomerList()
    await fetchCustomersAndResolve(sortCustomers)

    const sortKeySelect = screen.getByLabelText('정렬 기준')
    const sortDirSelect = screen.getByLabelText('정렬 방향')

    // 이름 오름차순: 영문 우선('apple' 203) -> 한글('김가나' 동률 ID asc: 202, 205) -> null 최하단(204)
    fireEvent.change(sortKeySelect, { target: { value: 'name' } })
    fireEvent.change(sortDirSelect, { target: { value: 'asc' } })
    expect(getVisibleCustomerIds()).toEqual(['203', '202', '205', '204'])

    // 나이 오름차순: 9(202) < 30(동률 ID asc: 204, 205) -> null 최하단(203)
    fireEvent.change(sortKeySelect, { target: { value: 'age' } })
    fireEvent.change(sortDirSelect, { target: { value: 'asc' } })
    expect(getVisibleCustomerIds()).toEqual(['202', '204', '205', '203'])

    // 등록일 내림차순: 01-15(203) -> 01-10(동률 ID asc: 202, 205) -> null 최하단(204)
    fireEvent.change(sortKeySelect, { target: { value: 'created_at' } })
    fireEvent.change(sortDirSelect, { target: { value: 'desc' } })
    expect(getVisibleCustomerIds()).toEqual(['203', '202', '205', '204'])
  })

  it('CUS-Q-05: 검색어·지역·연령·정렬 복합 적용 시 결과 건수 즉시 갱신 및 기존 .api-meta-bar 보존을 검증한다 [V4-CUS-05, V4-COM-10, AF-13BR-03]', async () => {
    const { container } = renderCustomerList()
    await fetchCustomersAndResolve(SYNTHETIC_CUSTOMERS)

    fireEvent.change(screen.getByLabelText('지역 필터'), {
      target: { value: '서울' },
    })
    fireEvent.change(screen.getByLabelText('연령 필터'), {
      target: { value: '30s' },
    })
    fireEvent.change(screen.getByLabelText('정렬 기준'), {
      target: { value: 'age' },
    })
    fireEvent.change(screen.getByLabelText('정렬 방향'), {
      target: { value: 'desc' },
    })

    expect(getVisibleCustomerIds()).toEqual(['101', '103'])
    expect(screen.getByRole('status').textContent).toContain(
      '전체 4건 중 2건 표시',
    )

    // RV-13D1A-03: 검색어 appleUser 추가 복합 적용 -> ID 103, 1건 표시 + 제거 시 복합 필터 결과 복원
    const searchInput = screen.getByLabelText('고객 검색')
    fireEvent.change(searchInput, { target: { value: 'appleUser' } })
    expect(getVisibleCustomerIds()).toEqual(['103'])
    expect(screen.getByRole('status').textContent).toContain(
      '전체 4건 중 1건 표시',
    )

    // 기존 .api-meta-bar의 원본 조회 건수(4건) 원문 보존
    const metaBar = container.querySelector('.api-meta-bar')
    expect(metaBar?.textContent).toContain('조회 건수:')
    expect(metaBar?.textContent).toContain('4건')

    // 검색어 제거 후 기존 지역·연령·정렬 복합 결과(101, 103) 복원 확인
    fireEvent.change(searchInput, { target: { value: '' } })
    expect(getVisibleCustomerIds()).toEqual(['101', '103'])
    expect(screen.getByRole('status').textContent).toContain(
      '전체 4건 중 2건 표시',
    )
  })

  it('CUS-Q-06: 원본 0건(툴바 미노출)과 필터 0건(전용 안내 + 초기화 버튼)의 UI 엄격 분리를 검증한다 [V4-CUS-05, V4-COM-09]', async () => {
    renderCustomerList()
    await fetchCustomersAndResolve([])

    // 원본 0건
    expect(
      screen.queryByRole('region', { name: '고객 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(
      screen.getByText('조회된 고객 데이터가 없습니다. (0건)'),
    ).not.toBeNull()

    // 데이터 수신 후 무일치 검색어 입력 -> 필터 0건
    await refreshCustomersAndResolve({
      data: SYNTHETIC_CUSTOMERS,
      error: null,
    })
    fireEvent.change(screen.getByLabelText('고객 검색'), {
      target: { value: '일치없음XYZ' },
    })

    expect(
      screen.getByRole('region', { name: '고객 검색 및 정렬 조건' }),
    ).not.toBeNull()
    expect(screen.getByRole('status').textContent).toContain(
      '전체 4건 중 0건 표시',
    )
    expect(
      screen.getByText(/검색 및 필터 조건에 맞는 고객 데이터가 없습니다/),
    ).not.toBeNull()
    expect(
      screen.queryByText('조회된 고객 데이터가 없습니다. (0건)'),
    ).toBeNull()
    expect(
      screen.getAllByRole('button', { name: '검색 조건 초기화' }).length,
    ).toBeGreaterThanOrEqual(1)
  })

  it('CUS-Q-07: 검색 조건 초기화 클릭 시 모든 조건·정렬·전체 행 복원, 포커스 복귀 및 추가 요청 0건을 검증한다 [V4-CUS-06, UI-CL-04B]', async () => {
    const controller = getController()
    renderCustomerList()
    await fetchCustomersAndResolve(SYNTHETIC_CUSTOMERS)

    const callsAfterFetch = controller.mocks.from.mock.calls.length

    fireEvent.change(screen.getByLabelText('고객 검색'), {
      target: { value: '김가나' },
    })
    fireEvent.change(screen.getByLabelText('지역 필터'), {
      target: { value: '서울' },
    })
    fireEvent.change(screen.getByLabelText('연령 필터'), {
      target: { value: '30s' },
    })
    fireEvent.change(screen.getByLabelText('정렬 기준'), {
      target: { value: 'age' },
    })
    fireEvent.change(screen.getByLabelText('정렬 방향'), {
      target: { value: 'desc' },
    })
    expect(getVisibleCustomerIds()).toEqual(['101'])

    const toolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    fireEvent.click(
      within(toolbar).getByRole('button', { name: '검색 조건 초기화' }),
    )

    expect(screen.getByLabelText('고객 검색').value).toBe('')
    expect(screen.getByLabelText('지역 필터').value).toBe('')
    expect(screen.getByLabelText('연령 필터').value).toBe('all')
    expect(screen.getByLabelText('정렬 기준').value).toBe('id')
    expect(screen.getByLabelText('정렬 방향').value).toBe('asc')
    expect(getVisibleCustomerIds()).toEqual(['101', '102', '103', '104'])
    expect(document.activeElement).toBe(screen.getByLabelText('고객 검색'))
    expect(controller.mocks.from.mock.calls.length).toBe(callsAfterFetch)
  })

  it('CUS-Q-08: 전 필드가 null인 고객 행 포함 시 검색·필터·정렬에서 예외 0건과 최하단 배치를 검증한다 [V4-COM-06]', async () => {
    const rowsWithAllNull = [
      ...SYNTHETIC_CUSTOMERS.slice(0, 2),
      {
        id: 999,
        name: null,
        email: null,
        city: null,
        age: null,
        created_at: null,
      },
    ]

    renderCustomerList()
    await fetchCustomersAndResolve(rowsWithAllNull)

    fireEvent.change(screen.getByLabelText('고객 검색'), {
      target: { value: '김' },
    })
    expect(getVisibleCustomerIds()).toEqual(['101'])

    fireEvent.change(screen.getByLabelText('고객 검색'), {
      target: { value: '' },
    })

    // RV-13D1A-05: null 지역·연령 고객(999) 포함 상태에서 지역·연령 필터 조작 및 초기화 복원 검증
    fireEvent.change(screen.getByLabelText('지역 필터'), {
      target: { value: '서울' },
    })
    expect(getVisibleCustomerIds()).toEqual(['101'])

    fireEvent.change(screen.getByLabelText('지역 필터'), {
      target: { value: '' },
    })
    fireEvent.change(screen.getByLabelText('연령 필터'), {
      target: { value: 'unknown' },
    })
    expect(getVisibleCustomerIds()).toEqual(['999'])

    fireEvent.change(screen.getByLabelText('연령 필터'), {
      target: { value: '30s' },
    })
    expect(getVisibleCustomerIds()).toEqual(['101'])

    const toolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    fireEvent.click(
      within(toolbar).getByRole('button', { name: '검색 조건 초기화' }),
    )
    expect(getVisibleCustomerIds()).toEqual(['101', '102', '999'])

    fireEvent.change(screen.getByLabelText('정렬 기준'), {
      target: { value: 'name' },
    })
    fireEvent.change(screen.getByLabelText('정렬 방향'), {
      target: { value: 'desc' },
    })
    expect(getVisibleCustomerIds()[2]).toBe('999')

    fireEvent.change(screen.getByLabelText('정렬 기준'), {
      target: { value: 'age' },
    })
    expect(getVisibleCustomerIds()[2]).toBe('999')
  })

  it('CUS-Q-09: 고객 검색·필터·정렬·초기화 중 원격 호출 0건 및 새로고침 +1건 양성 대조를 검증한다 [V4-COM-01]', async () => {
    const controller = getController()
    renderCustomerList()
    await fetchCustomersAndResolve(SYNTHETIC_CUSTOMERS)

    const fromBefore = controller.mocks.from.mock.calls.length
    const selectBefore =
      controller.getPendingSelectRequests('customers_practice').length

    fireEvent.change(screen.getByLabelText('고객 검색'), {
      target: { value: '서울' },
    })
    fireEvent.change(screen.getByLabelText('지역 필터'), {
      target: { value: '서울' },
    })
    fireEvent.change(screen.getByLabelText('연령 필터'), {
      target: { value: '30s' },
    })
    fireEvent.change(screen.getByLabelText('정렬 기준'), {
      target: { value: 'name' },
    })
    fireEvent.change(screen.getByLabelText('정렬 방향'), {
      target: { value: 'desc' },
    })
    fireEvent.click(screen.getByRole('button', { name: '검색 조건 초기화' }))

    expect(controller.mocks.from.mock.calls.length).toBe(fromBefore)
    expect(
      controller.getPendingSelectRequests('customers_practice').length,
    ).toBe(selectBefore)

    // 양성 대조: 명시적 데이터 새로고침 클릭 시 정확히 +1 증가
    await refreshCustomersAndResolve({
      data: SYNTHETIC_CUSTOMERS,
      error: null,
    })
    expect(controller.mocks.from.mock.calls.length).toBe(fromBefore + 1)
    expect(
      controller.getPendingSelectRequests('customers_practice').length,
    ).toBe(selectBefore + 1)
  })

  it('CUS-Q-10: 동일 세션 새로고침 성공 시 선택된 지역 필터(부산)가 새 데이터에 자동 재적용됨을 검증한다 [V4-CUS-02]', async () => {
    renderCustomerList()
    await fetchCustomersAndResolve(SYNTHETIC_CUSTOMERS)

    fireEvent.change(screen.getByLabelText('지역 필터'), {
      target: { value: '부산' },
    })
    expect(getVisibleCustomerIds()).toEqual(['102'])

    const refreshedRows = [
      {
        id: 301,
        name: '신규부산고객',
        email: 'busan-new@test.invalid',
        city: '부산',
        age: 27,
        created_at: '2026-02-01T00:00:00Z',
      },
      {
        id: 302,
        name: '신규서울고객',
        email: 'seoul-new@test.invalid',
        city: '서울',
        age: 33,
        created_at: '2026-02-02T00:00:00Z',
      },
    ]

    await refreshCustomersAndResolve({ data: refreshedRows, error: null })
    expect(screen.getByLabelText('지역 필터').value).toBe('부산')
    expect(getVisibleCustomerIds()).toEqual(['301'])
  })

  it('CUS-Q-11A: 새로고침 후 선택 지역(부산)이 소멸되면 임의 전체 확장 없이 0건 안내와 현재 데이터 없음 옵션을 유지하고 초기화로 복원됨을 검증한다 [V4-CUS-02, V4-CUS-06]', async () => {
    renderCustomerList()
    await fetchCustomersAndResolve(SYNTHETIC_CUSTOMERS)

    const citySelect = screen.getByLabelText('지역 필터')
    fireEvent.change(citySelect, { target: { value: '부산' } })
    expect(getVisibleCustomerIds()).toEqual(['102'])

    await refreshCustomersAndResolve({
      data: MOCK_FIXTURES.customersLatest,
      error: null,
    })

    // RV-13D1A-07: 재조회 후 지역 필터 DOM을 다시 조회하여 최신 참조를 검증한다.
    const citySelectAfterRefresh = screen.getByLabelText('지역 필터')
    expect(citySelectAfterRefresh.value).toBe('부산')
    const optionTexts = Array.from(citySelectAfterRefresh.options).map(
      (o) => o.text,
    )
    expect(optionTexts).toContain('부산 (현재 데이터에 없음)')
    expect(screen.getByRole('status').textContent).toContain(
      '전체 1건 중 0건 표시',
    )
    expect(
      screen.getByText(/검색 및 필터 조건에 맞는 고객 데이터가 없습니다/),
    ).not.toBeNull()

    const toolbar = screen.getByRole('region', {
      name: '고객 검색 및 정렬 조건',
    })
    fireEvent.click(
      within(toolbar).getByRole('button', { name: '검색 조건 초기화' }),
    )
    // RV-13D1A-07: 초기화 이후에도 최신 지역 필터 DOM을 재조회한다.
    expect(screen.getByLabelText('지역 필터').value).toBe('')
    expect(getVisibleCustomerIds()).toEqual(['9099'])
  })

  it('CUS-Q-11B: 새로고침 API 실패 시 오류 중 툴바 숨김 및 기존 지역 필터 보존 후 재조회 성공 시 자동 재적용됨을 검증한다 [V4-CUS-02, AF-13BR-02]', async () => {
    renderCustomerList()
    await fetchCustomersAndResolve(SYNTHETIC_CUSTOMERS)

    fireEvent.change(screen.getByLabelText('지역 필터'), {
      target: { value: '부산' },
    })
    expect(getVisibleCustomerIds()).toEqual(['102'])

    // 새로고침 API 실패 -> 툴바 숨김 + 오류 배너 표시
    await refreshCustomersAndResolve({
      data: null,
      error: { message: '일시적 네트워크 오류', status: 503, code: 'PGRST503' },
    })
    expect(
      screen.queryByRole('region', { name: '고객 검색 및 정렬 조건' }),
    ).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain(
      '일시적 네트워크 오류',
    )

    // 동일 세션 재조회 성공 -> 기존 '부산' 필터 보존·자동 재적용
    await refreshCustomersAndResolve({
      data: SYNTHETIC_CUSTOMERS,
      error: null,
    })
    expect(screen.getByLabelText('지역 필터').value).toBe('부산')
    expect(getVisibleCustomerIds()).toEqual(['102'])
  })
})
