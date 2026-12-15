/**
 * Data Explorer V4.0 공통 테이블 검색·필터·정렬 순수 함수 유틸리티
 *
 * - 원본 배열 및 원본 행 객체 불변성 보장
 * - 암묵적 0/문자열 강제 변환 및 Date 롤오버·0~99년 시프트 방지
 * - 고정 UTC+09:00 날짜 키 정책(RV-13BR-03) 및 결정적 4그룹 ID 비교기 제공
 */

// Step 13-BR 제3.7절 및 동결 시험(TQU-14, TQU-18B)의 영문(Latin) 우선 + 한글 가나다순
// 계약을 충족하면서 전순서(반대칭성·추이성)를 보장하기 위해 UCA 기반 Collator를 사용한다.
// (참고: ICU 'ko-KR' 기본 규칙은 한글을 라틴 문자보다 앞에 배치한다.)
const TEXT_COLLATOR = new Intl.Collator('en', {
  sensitivity: 'base',
  numeric: true,
})

const STRICT_DECIMAL_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)$/
const STRICT_INTEGER_PATTERN = /^[+-]?\d+$/
const PRICE_STRING_PATTERN = /^\d+(?:\.\d{1,2})?$/
const ISO_DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const ISO_TIMESTAMP_PATTERN =
  /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:(Z|z)|([+-])(\d{2}):?(\d{2}))?$/

const MAX_SAFE_BIGINT = 9007199254740991n
const MIN_SAFE_BIGINT = -9007199254740991n
const MAX_PRICE_NUMERIC_12_2 = 9999999999.99
const KST_OFFSET_MS = 9 * 60 * 60 * 1000
const MAX_TIMEZONE_OFFSET_MINUTES = 14 * 60
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/**
 * 윤년 여부를 수학적으로 판정한다.
 *
 * @param {number} year 1~9999 연도
 * @returns {boolean} 윤년 여부
 */
function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

/**
 * 지정 연·월의 실제 일수를 반환한다.
 *
 * @param {number} year 1~9999 연도
 * @param {number} month 1~12 월
 * @returns {number} 해당 월의 일수
 */
function getDaysInMonth(year, month) {
  if (month === 2) {
    return isLeapYear(year) ? 29 : 28
  }
  return MONTH_DAYS[month - 1] ?? 0
}

/**
 * 0~99년 1900년대 시프트 없이 정확한 UTC epoch milliseconds를 생성한다.
 *
 * @param {number} year 연도 (1~9999)
 * @param {number} month 월 (1~12)
 * @param {number} day 일 (1~31)
 * @param {number} hour 시 (0~23)
 * @param {number} minute 분 (0~59)
 * @param {number} second 초 (0~59)
 * @param {number} ms 밀리초 (0~999)
 * @returns {number} UTC epoch milliseconds
 */
function buildUtcEpochMs(year, month, day, hour, minute, second, ms) {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  date.setUTCHours(hour, minute, second, ms)
  return date.getTime()
}

/**
 * -0을 +0으로 정규화한다.
 *
 * @param {number} value 유한 숫자
 * @returns {number} 정규화된 숫자
 */
function normalizeZero(value) {
  return Object.is(value, -0) ? 0 : value
}

/**
 * 검색 대상 필드값 또는 검색어를 NFC 정규화·공백 제거·소문자 문자열로 변환한다.
 * 비문자열·비유한값의 암묵적 문자열 변환 오매칭을 차단한다.
 *
 * @param {unknown} value 입력값
 * @returns {string} 정규화된 검색 문자열
 */
export function normalizeSearchText(value) {
  if (typeof value === 'string') {
    return value.normalize('NFC').trim().toLowerCase()
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(normalizeZero(value)).toLowerCase()
  }
  return ''
}

/**
 * 동적 드롭다운 옵션 추출 및 필터 비교용 정규화 문자열을 반환한다.
 * Unicode NFC 및 앞뒤 공백 제거를 적용하되 대소문자를 보존한다.
 *
 * @param {unknown} value 입력값
 * @returns {string} 대소문자 보존 정규화 문자열
 */
export function normalizeOptionValue(value) {
  if (typeof value !== 'string') {
    return ''
  }
  return value.normalize('NFC').trim()
}

/**
 * 암묵적 0/1 변환을 차단하고 엄격한 유한 십진 숫자만 추출한다.
 *
 * @param {unknown} value 입력값
 * @returns {number | null} 유한 숫자 또는 null
 */
export function parseStrictNumber(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? normalizeZero(value) : null
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed || !STRICT_DECIMAL_PATTERN.test(trimmed)) {
      return null
    }
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? normalizeZero(parsed) : null
  }
  return null
}

/**
 * 0 이상의 안전 정수(연령·재고)를 검증한다.
 * 문자열 입력은 Number 변환 이전에 정수 형식 및 BigInt 안전 범위를 선행 검증한다.
 *
 * @param {unknown} value 입력값
 * @returns {number | null} 0 이상의 안전 정수 또는 null
 */
export function parseNonNegativeSafeInteger(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0
      ? normalizeZero(value)
      : null
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed || !STRICT_INTEGER_PATTERN.test(trimmed)) {
      return null
    }
    const bigValue = BigInt(trimmed)
    if (bigValue < 0n || bigValue > MAX_SAFE_BIGINT) {
      return null
    }
    return Number(bigValue)
  }
  return null
}

/**
 * 양의 안전 정수(주문 수량)를 검증한다.
 *
 * @param {unknown} value 입력값
 * @returns {number | null} 1 이상의 안전 정수 또는 null
 */
export function parsePositiveSafeInteger(value) {
  const parsed = parseNonNegativeSafeInteger(value)
  return parsed !== null && parsed > 0 ? parsed : null
}

/**
 * 상품 가격(PostgreSQL numeric(12,2) 범위: 0 ~ 9999999999.99)을 검증한다.
 * 문자열 입력은 소수점 이하 최대 2자리만 허용(반올림 금지)하며,
 * 이미 Number로 전달된 정상 소수 가격은 이진 부동소수점 한계를 고려해 오거부하지 않는다.
 *
 * @param {unknown} value 입력값
 * @returns {number | null} 유효한 비음수 상품 가격 또는 null
 */
export function parseNonNegativeFinitePrice(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0 || value > MAX_PRICE_NUMERIC_12_2) {
      return null
    }
    return normalizeZero(value)
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed || !PRICE_STRING_PATTERN.test(trimmed)) {
      return null
    }
    const parsed = Number(trimmed)
    if (
      !Number.isFinite(parsed) ||
      parsed < 0 ||
      parsed > MAX_PRICE_NUMERIC_12_2
    ) {
      return null
    }
    return normalizeZero(parsed)
  }
  return null
}

/**
 * 사용자 숫자 필터 입력을 empty / valid / invalid 상태로 검증한다.
 * 오류 판정 우선순위: NOT_A_NUMBER -> NEGATIVE_NOT_ALLOWED -> DECIMAL_NOT_ALLOWED -> UNSAFE_INTEGER.
 *
 * @param {unknown} rawInput 원시 입력값
 * @param {{
 *   allowNegative?: boolean,
 *   allowDecimal?: boolean,
 *   maxSafeOnly?: boolean
 * }} [options] 검증 옵션
 * @returns {{
 *   status: 'empty' | 'valid' | 'invalid',
 *   value: number | null,
 *   errorCode: 'NOT_A_NUMBER' | 'NEGATIVE_NOT_ALLOWED' | 'DECIMAL_NOT_ALLOWED' | 'UNSAFE_INTEGER' | null
 * }} 검증 결과 객체
 */
export function parseFilterNumberInput(rawInput, options = {}) {
  const {
    allowNegative = false,
    allowDecimal = true,
    maxSafeOnly = false,
  } = options && typeof options === 'object' ? options : {}

  if (
    rawInput === null ||
    rawInput === undefined ||
    (typeof rawInput === 'string' && rawInput.trim() === '')
  ) {
    return {
      status: 'empty',
      value: null,
      errorCode: null,
    }
  }

  const parsed = parseStrictNumber(rawInput)
  if (parsed === null) {
    return {
      status: 'invalid',
      value: null,
      errorCode: 'NOT_A_NUMBER',
    }
  }

  if (!allowNegative && parsed < 0) {
    return {
      status: 'invalid',
      value: null,
      errorCode: 'NEGATIVE_NOT_ALLOWED',
    }
  }

  const trimmedString = typeof rawInput === 'string' ? rawInput.trim() : null
  const hasRawDecimalFormat =
    trimmedString !== null && trimmedString.includes('.')

  if (!allowDecimal && (hasRawDecimalFormat || !Number.isInteger(parsed))) {
    return {
      status: 'invalid',
      value: null,
      errorCode: 'DECIMAL_NOT_ALLOWED',
    }
  }

  if (maxSafeOnly) {
    if (trimmedString !== null) {
      if (STRICT_INTEGER_PATTERN.test(trimmedString)) {
        const bigValue = BigInt(trimmedString)
        if (bigValue < MIN_SAFE_BIGINT || bigValue > MAX_SAFE_BIGINT) {
          return {
            status: 'invalid',
            value: null,
            errorCode: 'UNSAFE_INTEGER',
          }
        }
      } else {
        const [intPartRaw] = trimmedString.split('.')
        const intPart =
          intPartRaw === '' || intPartRaw === '+' || intPartRaw === '-'
            ? '0'
            : intPartRaw
        const bigIntPart = BigInt(intPart)
        if (bigIntPart < MIN_SAFE_BIGINT || bigIntPart > MAX_SAFE_BIGINT) {
          return {
            status: 'invalid',
            value: null,
            errorCode: 'UNSAFE_INTEGER',
          }
        }
      }
    } else if (typeof rawInput === 'number') {
      const isUnsafe = Number.isInteger(parsed)
        ? !Number.isSafeInteger(parsed)
        : Math.abs(parsed) > Number.MAX_SAFE_INTEGER
      if (isUnsafe) {
        return {
          status: 'invalid',
          value: null,
          errorCode: 'UNSAFE_INTEGER',
        }
      }
    }
  }

  return {
    status: 'valid',
    value: parsed,
    errorCode: null,
  }
}

/**
 * YYYY-MM-DD 달력 날짜의 형식, 연도 범위(0001~9999, 0000 거부), 윤년 및 월별 일수를 검증한다.
 *
 * @param {unknown} dateKey 날짜 문자열
 * @returns {{
 *   valid: true,
 *   normalized: string,
 *   year: number,
 *   month: number,
 *   day: number
 * } | {
 *   valid: false,
 *   normalized: null,
 *   reason: 'EMPTY' | 'INVALID_FORMAT' | 'OUT_OF_RANGE_YEAR' | 'INVALID_CALENDAR_DATE'
 * }} 달력 검증 결과
 */
export function parseStrictIsoDateKey(dateKey) {
  if (
    dateKey === null ||
    dateKey === undefined ||
    (typeof dateKey === 'string' && dateKey.trim() === '')
  ) {
    return {
      valid: false,
      normalized: null,
      reason: 'EMPTY',
    }
  }

  if (typeof dateKey !== 'string') {
    return {
      valid: false,
      normalized: null,
      reason: 'INVALID_FORMAT',
    }
  }

  const trimmed = dateKey.trim()
  const match = ISO_DATE_KEY_PATTERN.exec(trimmed)
  if (!match) {
    return {
      valid: false,
      normalized: null,
      reason: 'INVALID_FORMAT',
    }
  }

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])

  if (year < 1 || year > 9999) {
    return {
      valid: false,
      normalized: null,
      reason: 'OUT_OF_RANGE_YEAR',
    }
  }

  if (month < 1 || month > 12 || day < 1 || day > getDaysInMonth(year, month)) {
    return {
      valid: false,
      normalized: null,
      reason: 'INVALID_CALENDAR_DATE',
    }
  }

  return {
    valid: true,
    normalized: trimmed,
    year,
    month,
    day,
  }
}

/**
 * ISO 일시 문자열 또는 Date 객체를 결정적인 UTC epoch milliseconds로 변환한다.
 * - 순수 YYYY-MM-DD 및 시간대 미표기 타임스탬프는 고정 UTC+09:00으로 해석
 * - 소수 초 1~9자리를 허용하며 3자리 밀리초로 절사(반올림 금지)
 * - 오프셋 범위 -14:00 ~ +14:00 검증 및 롤오버 날짜 차단
 *
 * @param {unknown} value 타임스탬프 입력
 * @returns {number | null} UTC epoch milliseconds 또는 null
 */
export function parseTimestampMs(value) {
  if (value instanceof Date) {
    const ms = value.getTime()
    return Number.isFinite(ms) ? ms : null
  }

  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  if (!trimmed) {
    return null
  }

  if (ISO_DATE_KEY_PATTERN.test(trimmed)) {
    const dateInfo = parseStrictIsoDateKey(trimmed)
    if (!dateInfo.valid) {
      return null
    }
    return (
      buildUtcEpochMs(dateInfo.year, dateInfo.month, dateInfo.day, 0, 0, 0, 0) -
      KST_OFFSET_MS
    )
  }

  const match = ISO_TIMESTAMP_PATTERN.exec(trimmed)
  if (!match) {
    return null
  }

  const dateInfo = parseStrictIsoDateKey(match[1])
  if (!dateInfo.valid) {
    return null
  }

  const hour = Number(match[2])
  const minute = Number(match[3])
  const second = match[4] !== undefined ? Number(match[4]) : 0
  if (hour > 23 || minute > 59 || second > 59) {
    return null
  }

  const ms =
    match[5] !== undefined ? Number(match[5].padEnd(3, '0').slice(0, 3)) : 0

  let offsetMs = KST_OFFSET_MS
  if (match[6]) {
    offsetMs = 0
  } else if (match[7]) {
    const offsetHours = Number(match[8])
    const offsetMinutes = Number(match[9])
    const totalOffsetMinutes = offsetHours * 60 + offsetMinutes
    if (offsetMinutes > 59 || totalOffsetMinutes > MAX_TIMEZONE_OFFSET_MINUTES) {
      return null
    }
    const sign = match[7] === '+' ? 1 : -1
    offsetMs = sign * totalOffsetMinutes * 60 * 1000
  }

  return (
    buildUtcEpochMs(
      dateInfo.year,
      dateInfo.month,
      dateInfo.day,
      hour,
      minute,
      second,
      ms,
    ) - offsetMs
  )
}

/**
 * 유효 일시 입력을 고정 UTC+09:00 기준 네 자리 연도 날짜 키(YYYY-MM-DD)로 변환한다.
 * 역사적 Asia/Seoul 시간대 변동을 적용하지 않으며, 변환 결과가 0001~9999 범위를 벗어나면 null을 반환한다.
 *
 * @param {unknown} value 일시 입력
 * @returns {string | null} 고정 UTC+09:00 YYYY-MM-DD 날짜 키 또는 null
 */
export function toKstDateKey(value) {
  const epochMs = parseTimestampMs(value)
  if (epochMs === null) {
    return null
  }

  const shifted = new Date(epochMs + KST_OFFSET_MS)
  if (!Number.isFinite(shifted.getTime())) {
    return null
  }

  const year = shifted.getUTCFullYear()
  if (year < 1 || year > 9999) {
    return null
  }

  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0')
  const day = String(shifted.getUTCDate()).padStart(2, '0')
  return `${String(year).padStart(4, '0')}-${month}-${day}`
}

/**
 * ID 값을 4그룹 단조 전순서 비교용 내부 표현으로 정규화한다.
 * - Group 0: 안전 정수 Number 또는 정수 문자열(BigInt)
 * - Group 1: 안전 정수 초과 또는 비정수 유한 Number
 * - Group 2: 일반 비공백 문자열(NFC+trim)
 * - Group 3: 누락/비정상 ID(양방향 최하단)
 *
 * @param {unknown} id 비교 대상 ID
 * @returns {{ group: 0 | 1 | 2 | 3, value: bigint | number | string | null }} 정규화 결과
 */
function normalizeIdForCompare(id) {
  if (typeof id === 'number') {
    if (!Number.isFinite(id)) {
      return { group: 3, value: null }
    }
    if (Number.isSafeInteger(id)) {
      return { group: 0, value: BigInt(normalizeZero(id)) }
    }
    return { group: 1, value: id }
  }

  if (typeof id === 'string') {
    const trimmed = id.normalize('NFC').trim()
    if (!trimmed) {
      return { group: 3, value: null }
    }
    if (STRICT_INTEGER_PATTERN.test(trimmed)) {
      return { group: 0, value: BigInt(trimmed) }
    }
    return { group: 2, value: trimmed }
  }

  return { group: 3, value: null }
}

/**
 * 두 문자열을 1차 ko-KR Collator, 동률 시 2차 UTF-16 code-unit 기준으로 결정적 비교한다.
 *
 * @param {string} a 문자열 A
 * @param {string} b 문자열 B
 * @returns {-1 | 0 | 1} 비교 결과
 */
function compareStringsDeterministic(a, b) {
  const collatorDiff = TEXT_COLLATOR.compare(a, b)
  if (collatorDiff !== 0) {
    return collatorDiff < 0 ? -1 : 1
  }
  if (a === b) {
    return 0
  }
  return a < b ? -1 : 1
}

/**
 * Group 0~3 단조 전순서와 양방향 비정상 ID 최하단 배치를 보장하는 결정적 ID 비교기.
 *
 * @param {unknown} idA 비교 대상 A
 * @param {unknown} idB 비교 대상 B
 * @param {'asc' | 'desc'} [direction='asc'] 정렬 방향
 * @returns {-1 | 0 | 1} 비교 결과
 */
export function compareDeterministicIds(idA, idB, direction = 'asc') {
  const normA = normalizeIdForCompare(idA)
  const normB = normalizeIdForCompare(idB)

  // Group 3(누락/비정상)은 방향과 무관하게 항상 최하단 배치
  if (normA.group === 3 && normB.group === 3) {
    return 0
  }
  if (normA.group === 3) {
    return 1
  }
  if (normB.group === 3) {
    return -1
  }

  let cmp
  if (normA.group !== normB.group) {
    cmp = normA.group < normB.group ? -1 : 1
  } else if (normA.group === 0 || normA.group === 1) {
    cmp = normA.value < normB.value ? -1 : normA.value > normB.value ? 1 : 0
  } else {
    cmp = compareStringsDeterministic(normA.value, normB.value)
  }

  if (direction === 'desc') {
    return cmp === 0 ? 0 : -cmp
  }
  return cmp
}

/**
 * 행 객체의 지정 필드 중 하나라도 정규화된 검색어를 부분 포함하면 true를 반환한다.
 *
 * @param {unknown} row 대상 행 객체
 * @param {readonly string[]} fields 검색 대상 필드명 목록
 * @param {unknown} keyword 사용자 검색어
 * @returns {boolean} 검색어 일치 여부
 */
export function matchesKeyword(row, fields, keyword) {
  const normalizedKeyword = normalizeSearchText(keyword)
  if (!normalizedKeyword) {
    return true
  }
  if (
    !row ||
    typeof row !== 'object' ||
    !Array.isArray(fields) ||
    fields.length === 0
  ) {
    return false
  }
  return fields.some((field) =>
    normalizeSearchText(row[field]).includes(normalizedKeyword),
  )
}

/**
 * text / number / date 타입별 값을 비교하되 null 및 비정상값은 양방향 모두 최하단에 배치한다.
 * 미지원 비교 타입은 항상 0을 반환하며, 지원 타입 + 잘못된 direction은 asc로 폴백한다.
 *
 * @param {unknown} a 비교 대상 A
 * @param {unknown} b 비교 대상 B
 * @param {'text' | 'number' | 'date'} type 비교 타입
 * @param {'asc' | 'desc'} [direction='asc'] 정렬 방향
 * @returns {-1 | 0 | 1} 비교 결과
 */
export function compareNullableValues(a, b, type, direction = 'asc') {
  if (type !== 'text' && type !== 'number' && type !== 'date') {
    return 0
  }

  let valA
  let valB

  if (type === 'text') {
    const normA = normalizeOptionValue(a)
    const normB = normalizeOptionValue(b)
    valA = normA || null
    valB = normB || null
  } else if (type === 'number') {
    valA = parseStrictNumber(a)
    valB = parseStrictNumber(b)
  } else {
    valA = parseTimestampMs(a)
    valB = parseTimestampMs(b)
  }

  if (valA === null && valB === null) {
    return 0
  }
  if (valA === null) {
    return 1
  }
  if (valB === null) {
    return -1
  }

  let cmp
  if (type === 'text') {
    const collatorDiff = TEXT_COLLATOR.compare(valA, valB)
    cmp = collatorDiff < 0 ? -1 : collatorDiff > 0 ? 1 : 0
  } else {
    cmp = valA < valB ? -1 : valA > valB ? 1 : 0
  }

  const effectiveDirection = direction === 'desc' ? 'desc' : 'asc'
  if (effectiveDirection === 'desc') {
    return cmp === 0 ? 0 : -cmp
  }
  return cmp
}

/**
 * 행 배열의 지정 필드에서 유효한 옵션을 중복 제거(대소문자 보존 NFC+trim)하고 결정적으로 정렬한다.
 *
 * @param {readonly Record<string, unknown>[]} rows 대상 행 배열
 * @param {string} field 추출 대상 필드명
 * @returns {string[]} 정렬된 고유 옵션 배열
 */
export function extractDistinctSortedOptions(rows, field) {
  if (!Array.isArray(rows) || typeof field !== 'string' || !field) {
    return []
  }

  const distinct = new Set()
  for (const row of rows) {
    const optionValue = normalizeOptionValue(row?.[field])
    if (optionValue) {
      distinct.add(optionValue)
    }
  }

  return Array.from(distinct).sort(compareStringsDeterministic)
}

/**
 * 원본 배열 및 행 객체를 변이하지 않고 검색 -> 복수 필터(AND) -> 정렬 파이프라인을 적용한다.
 * - 미등록 또는 유보 sortKey는 기본 id 오름차순으로 안전 폴백
 * - 1차 정렬 키 동률 시 보조 ID 정렬은 항상 오름차순(asc) 고정
 * - 보조 ID까지 동률 시 원본 배열 인덱스 오름차순으로 최종 tie-break
 *
 * @template T
 * @param {readonly T[]} rows 원본 행 배열
 * @param {{
 *   keyword?: string,
 *   searchFields?: readonly string[],
 *   filterPredicates?: readonly ((row: T) => boolean)[],
 *   sortKey?: string,
 *   sortDirection?: 'asc' | 'desc',
 *   sortConfig?: Record<string, { type: 'id' | 'text' | 'number' | 'date', getValue?: (row: T) => unknown }>,
 *   getRowId?: (row: T) => unknown
 * }} [options] 쿼리 실행 옵션
 * @returns {T[]} 신규 파생 행 배열
 */
export function applyTableQuery(rows, options = {}) {
  if (!Array.isArray(rows)) {
    return []
  }

  const safeOptions = options && typeof options === 'object' ? options : {}
  const {
    keyword = '',
    searchFields = [],
    filterPredicates = [],
    sortKey = 'id',
    sortDirection = 'asc',
    sortConfig = {},
    getRowId = (row) => row?.id,
  } = safeOptions

  const validPredicates = Array.isArray(filterPredicates)
    ? filterPredicates.filter((predicate) => typeof predicate === 'function')
    : []
  const safeSortConfig =
    sortConfig && typeof sortConfig === 'object' ? sortConfig : {}

  const isRegisteredSort =
    typeof sortKey === 'string' && Object.hasOwn(safeSortConfig, sortKey)
  const isFallbackToDefaultId = sortKey !== 'id' && !isRegisteredSort
  const effectiveSortKey = isFallbackToDefaultId ? 'id' : sortKey
  const effectiveDirection = isFallbackToDefaultId
    ? 'asc'
    : sortDirection === 'desc'
      ? 'desc'
      : 'asc'

  const wrapped = []
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    if (!matchesKeyword(row, searchFields, keyword)) {
      continue
    }

    let passesAllFilters = true
    for (const predicate of validPredicates) {
      if (!predicate(row)) {
        passesAllFilters = false
        break
      }
    }

    if (passesAllFilters) {
      wrapped.push({ row, originalIndex: index })
    }
  }

  const sortMeta = safeSortConfig[effectiveSortKey]
  const isIdPrimarySort =
    effectiveSortKey === 'id' || sortMeta?.type === 'id'

  wrapped.sort((itemA, itemB) => {
    let primaryCmp
    if (isIdPrimarySort) {
      primaryCmp = compareDeterministicIds(
        getRowId(itemA.row),
        getRowId(itemB.row),
        effectiveDirection,
      )
    } else {
      const valueA =
        typeof sortMeta?.getValue === 'function'
          ? sortMeta.getValue(itemA.row)
          : itemA.row?.[effectiveSortKey]
      const valueB =
        typeof sortMeta?.getValue === 'function'
          ? sortMeta.getValue(itemB.row)
          : itemB.row?.[effectiveSortKey]
      primaryCmp = compareNullableValues(
        valueA,
        valueB,
        sortMeta?.type,
        effectiveDirection,
      )
    }

    if (primaryCmp !== 0) {
      return primaryCmp
    }

    if (!isIdPrimarySort) {
      const secondaryIdCmp = compareDeterministicIds(
        getRowId(itemA.row),
        getRowId(itemB.row),
        'asc',
      )
      if (secondaryIdCmp !== 0) {
        return secondaryIdCmp
      }
    }

    return itemA.originalIndex - itemB.originalIndex
  })

  return wrapped.map((item) => item.row)
}
