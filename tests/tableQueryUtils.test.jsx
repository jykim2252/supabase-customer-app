import { describe, expect, it } from 'vitest'
import {
  applyTableQuery,
  compareDeterministicIds,
  compareNullableValues,
  extractDistinctSortedOptions,
  matchesKeyword,
  normalizeOptionValue,
  normalizeSearchText,
  parseFilterNumberInput,
  parseNonNegativeFinitePrice,
  parseNonNegativeSafeInteger,
  parsePositiveSafeInteger,
  parseStrictIsoDateKey,
  parseStrictNumber,
  parseTimestampMs,
  toKstDateKey,
} from '../src/utils/tableQueryUtils'

/**
 * 테스트 대상 행 배열과 내부 행 객체를 재귀적으로 동결한다.
 *
 * @template T
 * @param {T} target 동결 대상
 * @returns {T} 동결된 객체
 */
function deepFreeze(target) {
  if (target && typeof target === 'object' && !Object.isFrozen(target)) {
    Object.freeze(target)
    for (const value of Object.values(target)) {
      deepFreeze(value)
    }
  }
  return target
}

/**
 * 비교기 반환값이 유한한 숫자인지 선행 검증한 뒤 부호를 정규화한다.
 * NaN·undefined·null 등의 비정상 반환이 가려지지 않도록 하고,
 * Object.is(0, -0) 차이에 의한 가짜 실패를 방지한다.
 *
 * @param {unknown} value 비교기 반환값
 * @returns {-1 | 0 | 1} 정규화된 부호
 */
function normalizeSign(value) {
  expect(typeof value).toBe('number')
  expect(Number.isFinite(value)).toBe(true)
  if (value === 0) {
    return 0
  }
  return value < 0 ? -1 : 1
}

describe('Step 13-C1A: tableQueryUtils 공통 순수 함수 계약 시험', () => {
  it('TQU-01: normalizeSearchText와 matchesKeyword는 앞뒤 공백을 제거하고 영문 대소문자를 무시하며 공백 전용 검색어를 미입력으로 처리한다', () => {
    expect(normalizeSearchText('  Kim_Test  ')).toBe('kim_test')
    expect(normalizeSearchText('   \t\n  ')).toBe('')

    const row = {
      name: '[MOCK] Kim철수',
      email: 'MOCK-User@Test.Invalid',
      city: 'Seoul',
    }
    expect(matchesKeyword(row, ['name', 'email', 'city'], '  kim  ')).toBe(true)
    expect(matchesKeyword(row, ['name', 'email', 'city'], 'MOCK-USER')).toBe(
      true,
    )
    expect(matchesKeyword(row, ['name', 'email', 'city'], '   ')).toBe(true)
    expect(matchesKeyword(row, ['name', 'email', 'city'], '')).toBe(true)
    expect(matchesKeyword(row, ['name', 'email', 'city'], 'busan')).toBe(false)
  })

  it('TQU-02: normalizeSearchText와 matchesKeyword는 Unicode NFD 자모 분해 문자열과 NFC 한글 검색어를 정규화해 부분 일치 판정한다', () => {
    const nfdHangul = '\u1100\u1161\u1102\u1161\u1103\u1161' // NFD '가나다'
    const nfcHangul = '가나다'

    expect(normalizeSearchText(nfdHangul)).toBe(nfcHangul)
    expect(
      matchesKeyword({ name: `상품_${nfdHangul}_테스트` }, ['name'], nfcHangul),
    ).toBe(true)
    expect(
      matchesKeyword({ name: `상품_${nfcHangul}_테스트` }, ['name'], nfdHangul),
    ).toBe(true)
  })

  it('TQU-03: normalizeSearchText와 matchesKeyword는 null·undefined·객체·배열·boolean·비유한 숫자를 안전 처리하고 오매칭을 방지한다', () => {
    expect(normalizeSearchText(null)).toBe('')
    expect(normalizeSearchText(undefined)).toBe('')
    expect(normalizeSearchText({})).toBe('')
    expect(normalizeSearchText(['a'])).toBe('')
    expect(normalizeSearchText(true)).toBe('')
    expect(normalizeSearchText(false)).toBe('')
    expect(normalizeSearchText(Number.NaN)).toBe('')
    expect(normalizeSearchText(Number.POSITIVE_INFINITY)).toBe('')

    const malformedRow = {
      name: null,
      email: undefined,
      city: { nested: 'seoul' },
      note: true,
    }
    expect(
      matchesKeyword(malformedRow, ['name', 'email', 'city', 'note'], 'object'),
    ).toBe(false)
    expect(
      matchesKeyword(malformedRow, ['name', 'email', 'city', 'note'], 'true'),
    ).toBe(false)
    expect(matchesKeyword(null, ['name'], 'kim')).toBe(false)
    expect(matchesKeyword({ name: '김시험' }, [], '김')).toBe(false)
  })

  it('TQU-04: parseStrictNumber와 parseFilterNumberInput은 실제 0·-0·정상 숫자 문자열·소수를 파싱하고 0과 빈 문자열을 구분한다', () => {
    expect(Object.is(parseStrictNumber(0), 0)).toBe(true)
    expect(Object.is(parseStrictNumber(-0), 0)).toBe(true)
    expect(parseStrictNumber('0')).toBe(0)
    expect(parseStrictNumber(' 55000 ')).toBe(55000)
    expect(parseStrictNumber('12.5')).toBe(12.5)
    expect(parseStrictNumber(-3.5)).toBe(-3.5)
    expect(parseStrictNumber('-3.5')).toBe(-3.5)

    expect(parseFilterNumberInput('0')).toEqual({
      status: 'valid',
      value: 0,
      errorCode: null,
    })
    expect(parseFilterNumberInput(0)).toEqual({
      status: 'valid',
      value: 0,
      errorCode: null,
    })
    expect(parseFilterNumberInput('')).toEqual({
      status: 'empty',
      value: null,
      errorCode: null,
    })
    expect(parseFilterNumberInput('   ')).toEqual({
      status: 'empty',
      value: null,
      errorCode: null,
    })
  })

  it('TQU-05: parseStrictNumber는 null·undefined·빈 문자열·boolean·배열·객체의 암묵적 0 또는 1 변환을 차단한다', () => {
    expect(parseStrictNumber(null)).toBeNull()
    expect(parseStrictNumber(undefined)).toBeNull()
    expect(parseStrictNumber('')).toBeNull()
    expect(parseStrictNumber('   ')).toBeNull()
    expect(parseStrictNumber(false)).toBeNull()
    expect(parseStrictNumber(true)).toBeNull()
    expect(parseStrictNumber([])).toBeNull()
    expect(parseStrictNumber([1])).toBeNull()
    expect(parseStrictNumber({})).toBeNull()
  })

  it('TQU-06A: parseFilterNumberInput은 비유한·비표준·음수 금지·원시 소수 형식(allowDecimal=false) 입력에 정확한 오류 코드를 반환한다', () => {
    for (const invalidInput of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      'NaN',
      'Infinity',
      '1e5',
      '0x10',
      '12px',
      '1,000',
    ]) {
      expect(parseFilterNumberInput(invalidInput)).toEqual({
        status: 'invalid',
        value: null,
        errorCode: 'NOT_A_NUMBER',
      })
    }

    expect(
      parseFilterNumberInput('-10', { allowNegative: false }),
    ).toEqual({
      status: 'invalid',
      value: null,
      errorCode: 'NEGATIVE_NOT_ALLOWED',
    })

    // RV-13BR-01: Number 변환으로 소수가 소실되는 문자열('25.0', '1.00000000000000001')도 원시 형식으로 검출
    for (const decimalRaw of ['25.0', '25.5', '1.00000000000000001']) {
      expect(
        parseFilterNumberInput(decimalRaw, {
          allowNegative: false,
          allowDecimal: false,
        }),
      ).toEqual({
        status: 'invalid',
        value: null,
        errorCode: 'DECIMAL_NOT_ALLOWED',
      })
    }
  })

  it('TQU-06B: parseFilterNumberInput은 maxSafeOnly 경계, BigInt 문자열 검증, 오류 판정 우선순위 및 정상 소수 통화 허용을 보장한다', () => {
    expect(
      parseFilterNumberInput('9007199254740991', {
        allowNegative: false,
        allowDecimal: false,
        maxSafeOnly: true,
      }),
    ).toEqual({
      status: 'valid',
      value: 9007199254740991,
      errorCode: null,
    })

    for (const unsafeInput of [
      '9007199254740992',
      '9007199254740993',
      9007199254740992,
    ]) {
      expect(
        parseFilterNumberInput(unsafeInput, {
          allowNegative: false,
          allowDecimal: false,
          maxSafeOnly: true,
        }),
      ).toEqual({
        status: 'invalid',
        value: null,
        errorCode: 'UNSAFE_INTEGER',
      })
    }

    expect(
      parseFilterNumberInput('-9007199254740992', {
        allowNegative: true,
        allowDecimal: false,
        maxSafeOnly: true,
      }),
    ).toEqual({
      status: 'invalid',
      value: null,
      errorCode: 'UNSAFE_INTEGER',
    })

    // 오류 판정 우선순위: NEGATIVE_NOT_ALLOWED > DECIMAL_NOT_ALLOWED > UNSAFE_INTEGER
    expect(
      parseFilterNumberInput('-1.5', {
        allowNegative: false,
        allowDecimal: false,
        maxSafeOnly: true,
      }),
    ).toEqual({
      status: 'invalid',
      value: null,
      errorCode: 'NEGATIVE_NOT_ALLOWED',
    })
    expect(
      parseFilterNumberInput('9007199254740993.5', {
        allowNegative: false,
        allowDecimal: false,
        maxSafeOnly: true,
      }),
    ).toEqual({
      status: 'invalid',
      value: null,
      errorCode: 'DECIMAL_NOT_ALLOWED',
    })

    // 정상 소수 통화 필터 입력은 Number.isSafeInteger로 오분류되지 않음
    expect(
      parseFilterNumberInput('12.50', {
        allowNegative: false,
        allowDecimal: true,
        maxSafeOnly: false,
      }),
    ).toEqual({
      status: 'valid',
      value: 12.5,
      errorCode: null,
    })
  })

  it('TQU-06C: RV-13BR-01/02 업무 정수 검증기(parseNonNegativeSafeInteger, parsePositiveSafeInteger)는 BigInt 선행 검증 및 원시 소수 문자열 거부를 준수한다', () => {
    // 연령·재고: 0 이상 안전 정수 허용
    expect(parseNonNegativeSafeInteger(0)).toBe(0)
    expect(parseNonNegativeSafeInteger('0')).toBe(0)
    expect(parseNonNegativeSafeInteger('25')).toBe(25)
    expect(parseNonNegativeSafeInteger(' 25 ')).toBe(25)
    expect(parseNonNegativeSafeInteger('9007199254740991')).toBe(
      9007199254740991,
    )
    // JavaScript Number 25.0은 런타임에서 25와 구별 불가하므로 허용됨
    expect(parseNonNegativeSafeInteger(25.0)).toBe(25)

    // 원시 소수 문자열, 안전 정수 초과 문자열/Number, 음수는 모두 무효
    for (const invalidNonNeg of [
      '25.0',
      '25.5',
      '1.00000000000000001',
      '9007199254740992',
      '9007199254740993',
      9007199254740992,
      -1,
      '-1',
      25.5,
      null,
      undefined,
      '',
    ]) {
      expect(parseNonNegativeSafeInteger(invalidNonNeg)).toBeNull()
    }

    // 주문 수량: 양의 안전 정수만 허용 (0 거부)
    expect(parsePositiveSafeInteger(1)).toBe(1)
    expect(parsePositiveSafeInteger('25')).toBe(25)
    expect(parsePositiveSafeInteger('9007199254740991')).toBe(9007199254740991)
    for (const invalidPos of [
      0,
      '0',
      -1,
      '-5',
      '25.0',
      '25.5',
      '1.00000000000000001',
      '9007199254740992',
      '9007199254740993',
      9007199254740992,
      1.5,
      null,
    ]) {
      expect(parsePositiveSafeInteger(invalidPos)).toBeNull()
    }
  })

  it('TQU-06D: RV-13BR-02 상품 가격 검증기(parseNonNegativeFinitePrice)는 numeric(12,2) 범위, 문자열 최대 소수 2자리 및 부동소수점 정상 Number 가격을 검증한다', () => {
    expect(parseNonNegativeFinitePrice(0)).toBe(0)
    expect(parseNonNegativeFinitePrice('0')).toBe(0)
    expect(parseNonNegativeFinitePrice('12000.5')).toBe(12000.5)
    expect(parseNonNegativeFinitePrice('12000.50')).toBe(12000.5)
    expect(parseNonNegativeFinitePrice('9999999999.99')).toBe(9999999999.99)
    expect(parseNonNegativeFinitePrice(9999999999.99)).toBe(9999999999.99)

    // price * 100에 Number.isInteger를 단순 적용하면 오거부되는 대표 부동소수점 정상 가격들
    expect(parseNonNegativeFinitePrice(19.99)).toBe(19.99)
    expect(parseNonNegativeFinitePrice(0.14)).toBe(0.14)
    expect(parseNonNegativeFinitePrice(123456.78)).toBe(123456.78)

    // 음수, 최대값 초과, 소수 3자리 이상 문자열(반올림 금지), 비유한수 거부
    for (const invalidPrice of [
      -0.01,
      '-100',
      10000000000,
      '10000000000',
      '9999999999.999',
      '12000.505',
      '10.001',
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      null,
      '',
    ]) {
      expect(parseNonNegativeFinitePrice(invalidPrice)).toBeNull()
    }
  })

  it('TQU-07: compareDeterministicIds는 안전 정수 ID와 53비트 초과 정수 문자열 ID를 BigInt 정밀도 보존으로 비교한다', () => {
    expect(compareDeterministicIds(9, 30)).toBeLessThan(0)
    expect(compareDeterministicIds('9', '30')).toBeLessThan(0)
    expect(
      compareDeterministicIds('9007199254740992', '9007199254740993'),
    ).toBeLessThan(0)
    expect(
      compareDeterministicIds('9007199254740993', '9007199254740992'),
    ).toBeGreaterThan(0)
    expect(compareDeterministicIds(42, '42')).toBe(0)
  })

  it('TQU-08: compareDeterministicIds는 Group 1 데이터를 포함한 Group 0~3 단조 전순서와 양방향 비정상 ID 최하단 배치를 보장한다', () => {
    const samples = [
      null,
      'abc',
      9007199254740992, // Group 1: 안전 정수 초과 Number
      12.5, // Group 1: 비정수 Number
      30, // Group 0
      '9007199254740993', // Group 0: BigInt 정수 문자열
      Number.NaN, // Group 3
      9, // Group 0
      Number.POSITIVE_INFINITY, // Group 3
      'SEOUL', // Group 2
      {}, // Group 3
    ]

    const ascSorted = [...samples].sort((a, b) =>
      compareDeterministicIds(a, b, 'asc'),
    )
    // Group 0: 9, 30, '9007199254740993' -> Group 1: 12.5, 9007199254740992 -> Group 2: 'abc', 'SEOUL' -> Group 3: 최하단
    expect(ascSorted.slice(0, 5)).toEqual([
      9,
      30,
      '9007199254740993',
      12.5,
      9007199254740992,
    ])
    expect(ascSorted.slice(5, 7)).toEqual(['abc', 'SEOUL'])
    expect(ascSorted.slice(7)).toHaveLength(4)

    const descSorted = [...samples].sort((a, b) =>
      compareDeterministicIds(a, b, 'desc'),
    )
    // desc에서도 유효 그룹(0~2)만 역순이고 Group 3 4개는 여전히 최하단
    expect(descSorted.slice(0, 2)).toEqual(['SEOUL', 'abc'])
    expect(descSorted.slice(2, 7)).toEqual([
      9007199254740992,
      12.5,
      '9007199254740993',
      30,
      9,
    ])
    expect(descSorted.slice(7)).toHaveLength(4)
  })

  it('TQU-09A: compareDeterministicIds는 Group 0~3 전체 대표 조합에 대해 오름·내림차순 반대칭성 및 동률 0 일관성을 만족한다', () => {
    const ids = [
      9,
      '30',
      '9007199254740993',
      12.5,
      9007199254740992,
      'abc',
      'SEOUL',
      'Seoul',
      null,
      undefined,
      '',
      Number.NaN,
      Number.POSITIVE_INFINITY,
      {},
    ]

    for (const dir of ['asc', 'desc']) {
      for (const a of ids) {
        // 반사성: 동일 값 비교는 항상 0 (0/-0 정규화)
        expect(normalizeSign(compareDeterministicIds(a, a, dir))).toBe(0)
        for (const b of ids) {
          const ab = normalizeSign(compareDeterministicIds(a, b, dir))
          const ba = normalizeSign(compareDeterministicIds(b, a, dir))
          if (ab === 0) {
            expect(ba).toBe(0)
          } else {
            expect(ab).toBe(-ba)
          }
        }
      }
    }
  })

  it('TQU-09B: compareDeterministicIds는 Group 0~3 전체 대표 조합에 대해 오름·내림차순 추이성을 만족한다', () => {
    const ids = [
      9,
      '30',
      '9007199254740993',
      12.5,
      9007199254740992,
      'abc',
      'SEOUL',
      null,
      Number.NaN,
    ]

    for (const dir of ['asc', 'desc']) {
      for (const a of ids) {
        expect(normalizeSign(compareDeterministicIds(a, a, dir))).toBe(0)
        for (const b of ids) {
          const ab = normalizeSign(compareDeterministicIds(a, b, dir))
          if (ab > 0) continue
          for (const c of ids) {
            const bc = normalizeSign(compareDeterministicIds(b, c, dir))
            if (bc > 0) continue
            const ac = normalizeSign(compareDeterministicIds(a, c, dir))
            expect(ac).toBeLessThanOrEqual(0)
          }
        }
      }
    }
  })

  it('TQU-10A: parseStrictIsoDateKey는 윤년 2월 29일을 허용하고 평년 2월 29일 및 존재하지 않는 월말 날짜를 거부한다', () => {
    expect(parseStrictIsoDateKey('2024-02-29')).toEqual({
      valid: true,
      normalized: '2024-02-29',
      year: 2024,
      month: 2,
      day: 29,
    })

    for (const invalidDate of [
      '2025-02-29',
      '2026-02-30',
      '2026-04-31',
      '2026-13-01',
      '2026-00-10',
    ]) {
      expect(parseStrictIsoDateKey(invalidDate)).toEqual({
        valid: false,
        normalized: null,
        reason: 'INVALID_CALENDAR_DATE',
      })
    }
  })

  it('TQU-10B: parseStrictIsoDateKey는 0000년을 명시 거부하고 0001~9999 연도 및 100/400년 윤년 경계를 정확 검증한다', () => {
    expect(parseStrictIsoDateKey('0000-01-01')).toEqual({
      valid: false,
      normalized: null,
      reason: 'OUT_OF_RANGE_YEAR',
    })

    for (const [dateStr, y, m, d] of [
      ['0001-01-01', 1, 1, 1],
      ['0099-12-31', 99, 12, 31],
      ['0100-02-28', 100, 2, 28],
      ['2000-02-29', 2000, 2, 29],
      ['9999-12-31', 9999, 12, 31],
    ]) {
      expect(parseStrictIsoDateKey(dateStr)).toEqual({
        valid: true,
        normalized: dateStr,
        year: y,
        month: m,
        day: d,
      })
    }

    expect(parseStrictIsoDateKey('0100-02-29').valid).toBe(false)
    expect(parseStrictIsoDateKey('1900-02-29').valid).toBe(false)
  })

  it('TQU-11A: parseTimestampMs는 존재하지 않는 롤오버 날짜, 무효 시·분·초 및 Invalid Date 객체를 null로 차단한다', () => {
    expect(parseTimestampMs('2026-02-30T10:00:00Z')).toBeNull()
    expect(parseTimestampMs('2026-01-20T24:00:00Z')).toBeNull()
    expect(parseTimestampMs('2026-01-20T25:00:00Z')).toBeNull()
    expect(parseTimestampMs('2026-01-20T10:60:00Z')).toBeNull()
    expect(parseTimestampMs('2026-01-20T10:00:60Z')).toBeNull()
    expect(parseTimestampMs(new Date('invalid-date'))).toBeNull()
    expect(parseTimestampMs('invalid-date')).toBeNull()
    expect(parseTimestampMs(null)).toBeNull()
  })

  it('TQU-11B: parseTimestampMs는 무효 오프셋을 거부하고 소수 초 1~9자리를 3자리 밀리초로 절사하며 밀리초 동률 시 ID 보조 정렬과 연계된다', () => {
    expect(parseTimestampMs('2026-01-20T10:00:00+25:00')).toBeNull()
    expect(parseTimestampMs('2026-01-20T10:00:00+15:00')).toBeNull()
    expect(parseTimestampMs('2026-01-20T10:00:00+09:60')).toBeNull()
    expect(parseTimestampMs('2026-01-20T10:00:00-14:01')).toBeNull()

    // 6자리 PostgreSQL 마이크로초 및 9자리 나노초는 반올림 없이 3자리 ms 절사 (독립 절대 기대값 검증)
    const expectedTruncatedMs = Date.UTC(2026, 0, 20, 5, 0, 0, 123)
    const msA = parseTimestampMs('2026-01-20T05:00:00.123001Z')
    const msB = parseTimestampMs('2026-01-20T05:00:00.123999Z')
    const msNano = parseTimestampMs('2026-01-20T05:00:00.123999999Z')

    for (const parsed of [msA, msB, msNano]) {
      expect(typeof parsed).toBe('number')
      expect(Number.isFinite(parsed)).toBe(true)
      expect(parsed).toBe(expectedTruncatedMs)
    }

    // 자정 직전 .999999Z가 다음 날로 반올림되지 않아야 함
    expect(toKstDateKey('2026-01-20T14:59:59.999999Z')).toBe('2026-01-20')

    // 밀리초 동률 행은 ID 오름차순으로 보조 정렬
    const rows = [
      { id: 7002, orderedAt: '2026-01-20T05:00:00.123001Z' },
      { id: 7001, orderedAt: '2026-01-20T05:00:00.123999Z' },
    ]
    const sorted = applyTableQuery(rows, {
      sortKey: 'orderedAt',
      sortDirection: 'asc',
      sortConfig: { orderedAt: { type: 'date' } },
      getRowId: (row) => row.id,
    })
    expect(sorted.map((r) => r.id)).toEqual([7001, 7002])
  })

  it('TQU-12A: toKstDateKey는 UTC/고정 UTC+09:00 자정 경계를 정확하게 변환한다', () => {
    expect(toKstDateKey('2026-01-20T14:59:59Z')).toBe('2026-01-20')
    expect(toKstDateKey('2026-01-20T15:00:00Z')).toBe('2026-01-21')
  })

  it('TQU-12B: toKstDateKey는 0001~0099년 네 자리 연도 패딩을 보장하고 변환 결과 범위 초과(0000/10000년) 시 null을 반환한다', () => {
    expect(toKstDateKey('0001-01-01T00:00:00Z')).toBe('0001-01-01')
    expect(toKstDateKey('0099-12-31T14:59:59Z')).toBe('0099-12-31')
    expect(toKstDateKey('0099-12-31T15:00:00Z')).toBe('0100-01-01')
    // 고정 +09:00 적용 시 10000-01-01 -> 지원 범위 초과 null
    expect(toKstDateKey('9999-12-31T15:00:00Z')).toBeNull()
    // +10:00 오프셋의 0001-01-01T00:00:00은 UTC+09:00 기준 0000-12-31T23:00:00 -> 지원 범위 미만 null
    expect(toKstDateKey('0001-01-01T00:00:00+10:00')).toBeNull()
  })

  it('TQU-12C: RV-13BR-03 toKstDateKey는 역사적 Asia/Seoul 시간대 변동(+08:30, 1988 KDT +10:00) 대신 고정 UTC+09:00을 적용한다', () => {
    // 1955년 Asia/Seoul 역사적 오프셋은 +08:30(6월 1일 23:45)이나 고정 +09:00에서는 6월 2일 00:15
    expect(toKstDateKey('1955-06-01T15:15:00Z')).toBe('1955-06-02')
    // 1988년 7월 Asia/Seoul 서머타임은 +10:00(7월 2일 00:30)이나 고정 +09:00에서는 7월 1일 23:30
    expect(toKstDateKey('1988-07-01T14:30:00Z')).toBe('1988-07-01')
  })

  it('TQU-13: parseTimestampMs와 toKstDateKey는 순수 YYYY-MM-DD, 시간대 미표기 입력(고정 +09:00) 및 명시 오프셋(-14:00~+14:00)을 결정적으로 변환한다', () => {
    const expectedEntries = [
      ['2026-01-20', Date.UTC(2026, 0, 19, 15, 0, 0, 0)],
      ['2026-01-20T00:00:00+09:00', Date.UTC(2026, 0, 19, 15, 0, 0, 0)],
      ['2026-01-20T09:30:00', Date.UTC(2026, 0, 20, 0, 30, 0, 0)],
      ['2026-01-20T09:30:00+09:00', Date.UTC(2026, 0, 20, 0, 30, 0, 0)],
      ['2026-01-20T00:00:00+14:00', Date.UTC(2026, 0, 19, 10, 0, 0, 0)],
      ['2026-01-20T00:00:00-14:00', Date.UTC(2026, 0, 20, 14, 0, 0, 0)],
    ]

    for (const [input, expectedMs] of expectedEntries) {
      const actualMs = parseTimestampMs(input)
      expect(typeof actualMs).toBe('number')
      expect(Number.isFinite(actualMs)).toBe(true)
      expect(actualMs).toBe(expectedMs)
    }

    expect(toKstDateKey('2026-01-20T09:30:00')).toBe('2026-01-20')
  })

  it('TQU-14: compareNullableValues는 text 타입에 대해 한글·영문 오름차순 및 내림차순 정렬을 수행한다', () => {
    const values = ['하늘', '가나다', '나비', 'Banana', 'apple']
    const asc = [...values].sort((a, b) =>
      compareNullableValues(a, b, 'text', 'asc'),
    )
    const desc = [...values].sort((a, b) =>
      compareNullableValues(a, b, 'text', 'desc'),
    )
    expect(asc).toEqual(['apple', 'Banana', '가나다', '나비', '하늘'])
    expect(desc).toEqual(['하늘', '나비', '가나다', 'Banana', 'apple'])
  })

  it('TQU-15: compareNullableValues는 number와 date 타입을 사전식 오류가 아닌 수치·시간순으로 정렬한다', () => {
    const nums = [30, 9, 0, '100', 12.5]
    const sortedNums = [...nums].sort((a, b) =>
      compareNullableValues(a, b, 'number', 'asc'),
    )
    expect(sortedNums).toEqual([0, 9, 12.5, 30, '100'])

    const dates = [
      '2026-02-01T00:00:00Z',
      '2026-01-02T00:00:00Z',
      '2026-01-10T00:00:00Z',
    ]
    const sortedDates = [...dates].sort((a, b) =>
      compareNullableValues(a, b, 'date', 'asc'),
    )
    expect(sortedDates).toEqual([
      '2026-01-02T00:00:00Z',
      '2026-01-10T00:00:00Z',
      '2026-02-01T00:00:00Z',
    ])
  })

  it('TQU-16A: compareNullableValues는 null·NaN·Infinity·무효 날짜를 오름차순과 내림차순 모두 최하단에 배치한다', () => {
    const numberValues = [
      null,
      10,
      Number.NaN,
      0,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      5,
    ]
    const numberAsc = [...numberValues].sort((a, b) =>
      compareNullableValues(a, b, 'number', 'asc'),
    )
    const numberDesc = [...numberValues].sort((a, b) =>
      compareNullableValues(a, b, 'number', 'desc'),
    )

    expect(numberAsc).toHaveLength(numberValues.length)
    expect(numberDesc).toHaveLength(numberValues.length)
    expect(numberAsc.slice(0, 3)).toEqual([0, 5, 10])
    expect(numberDesc.slice(0, 3)).toEqual([10, 5, 0])
    for (const tail of [numberAsc.slice(3), numberDesc.slice(3)]) {
      expect(tail).toHaveLength(4)
      expect(tail).toContain(null)
      expect(tail).toContain(Number.POSITIVE_INFINITY)
      expect(tail).toContain(Number.NEGATIVE_INFINITY)
      expect(tail.some((v) => Number.isNaN(v))).toBe(true)
    }

    // RV-13C1A-01: 비정상 날짜(null, 롤오버 무효일, invalid-date) 양방향 최하단 및 길이·무누락 검증
    const dateValues = [
      null,
      '2026-02-30T00:00:00Z',
      '2026-01-02T00:00:00Z',
      'invalid-date',
      '2026-01-01T00:00:00Z',
    ]
    const dateAsc = [...dateValues].sort((a, b) =>
      compareNullableValues(a, b, 'date', 'asc'),
    )
    const dateDesc = [...dateValues].sort((a, b) =>
      compareNullableValues(a, b, 'date', 'desc'),
    )

    expect(dateAsc).toHaveLength(dateValues.length)
    expect(dateDesc).toHaveLength(dateValues.length)
    expect(dateAsc.slice(0, 2)).toEqual([
      '2026-01-01T00:00:00Z',
      '2026-01-02T00:00:00Z',
    ])
    expect(dateDesc.slice(0, 2)).toEqual([
      '2026-01-02T00:00:00Z',
      '2026-01-01T00:00:00Z',
    ])
    for (const dateTail of [dateAsc.slice(2), dateDesc.slice(2)]) {
      expect(dateTail).toHaveLength(3)
      expect(dateTail).toContain(null)
      expect(dateTail).toContain('2026-02-30T00:00:00Z')
      expect(dateTail).toContain('invalid-date')
    }
  })

  it('TQU-16B: RV-13BR-04 미지원 비교 타입은 항상 0을 반환하며, 지원 타입 + 잘못된 direction은 독립적으로 asc 폴백한다', () => {
    // 1) 미지원 비교 타입 -> 항상 0
    expect(compareNullableValues(10, 5, 'unsupported_type', 'asc')).toBe(0)
    expect(compareNullableValues(5, 10, 'unsupported_type', 'desc')).toBe(0)

    // 2) 지원되는 비교 타입 + 잘못된 direction -> 반드시 asc 폴백 (미지원 타입과 독립 검증)
    expect(compareNullableValues(5, 10, 'number', 'invalid')).toBeLessThan(0)
    expect(compareNullableValues(10, 5, 'number', null)).toBeGreaterThan(0)
    expect(compareNullableValues('가나다', '하늘', 'text', 'sideways')).toBeLessThan(
      0,
    )
    expect(
      compareNullableValues(
        '2026-01-01T00:00:00Z',
        '2026-02-01T00:00:00Z',
        'date',
        'unknown',
      ),
    ).toBeLessThan(0)
  })

  it('TQU-17: compareNullableValues는 number·text·date 전 타입에서 반대칭성(Object.is 0/-0 회피) 및 추이성을 만족한다', () => {
    const cases = [
      { type: 'number', items: [0, 5, '10', 12.5, null, Number.NaN] },
      { type: 'text', items: ['apple', 'Banana', '가나다', '하늘', null, ''] },
      {
        type: 'date',
        items: [
          '2026-01-01T00:00:00Z',
          '2026-01-10T00:00:00Z',
          '2026-02-01T00:00:00Z',
          null,
          'invalid-date',
        ],
      },
    ]

    for (const { type, items } of cases) {
      for (const dir of ['asc', 'desc']) {
        for (const a of items) {
          expect(
            normalizeSign(compareNullableValues(a, a, type, dir)),
          ).toBe(0)
          for (const b of items) {
            const ab = normalizeSign(compareNullableValues(a, b, type, dir))
            const ba = normalizeSign(compareNullableValues(b, a, type, dir))
            if (ab === 0) {
              expect(ba).toBe(0)
            } else {
              expect(ab).toBe(-ba)
            }
          }
        }

        for (const a of items) {
          for (const b of items) {
            const ab = normalizeSign(compareNullableValues(a, b, type, dir))
            if (ab > 0) continue
            for (const c of items) {
              const bc = normalizeSign(compareNullableValues(b, c, type, dir))
              if (bc > 0) continue
              const ac = normalizeSign(compareNullableValues(a, c, type, dir))
              expect(ac).toBeLessThanOrEqual(0)
            }
          }
        }
      }
    }
  })

  it('TQU-18A: extractDistinctSortedOptions는 공백·중복·null을 제거하고 한글순으로 정렬하며 원본 배열을 변이하지 않는다', () => {
    const rows = deepFreeze([
      { id: 1, city: '서울' },
      { id: 2, city: ' 서울 ' },
      { id: 3, city: null },
      { id: 4, city: '   ' },
      { id: 5, city: '부산' },
    ])

    expect(extractDistinctSortedOptions(rows, 'city')).toEqual(['부산', '서울'])
  })

  it('TQU-18B: normalizeOptionValue와 extractDistinctSortedOptions는 Seoul·SEOUL·공백 포함 Seoul·서울에서 대소문자를 보존하고 오병합을 방지한다', () => {
    expect(normalizeOptionValue(' Seoul ')).toBe('Seoul')
    expect(normalizeOptionValue('SEOUL')).toBe('SEOUL')
    expect(normalizeOptionValue(null)).toBe('')

    const rows = [
      { id: 1, city: 'Seoul' },
      { id: 2, city: 'SEOUL' },
      { id: 3, city: ' Seoul ' },
      { id: 4, city: '서울' },
    ]
    const options = extractDistinctSortedOptions(rows, 'city')
    expect(options).toEqual(['SEOUL', 'Seoul', '서울'])

    const matchedSeoul = rows.filter(
      (row) => normalizeOptionValue(row.city) === normalizeOptionValue('Seoul'),
    )
    expect(matchedSeoul.map((r) => r.id)).toEqual([1, 3])
  })

  it('TQU-19: applyTableQuery는 검색어, 복수 도메인 필터(AND 결합) 및 정렬을 순수 파이프라인으로 조합한다', () => {
    const rows = [
      { id: 3, name: '김민수', city: '서울', age: 35 },
      { id: 1, name: '김철수', city: '서울', age: 28 },
      { id: 2, name: '김영희', city: '부산', age: 25 },
      { id: 4, name: '박지훈', city: '서울', age: 31 },
    ]

    const result = applyTableQuery(rows, {
      keyword: '김',
      searchFields: ['name'],
      filterPredicates: [
        (row) => normalizeOptionValue(row.city) === '서울',
        (row) => row.age >= 20,
      ],
      sortKey: 'age',
      sortDirection: 'asc',
      sortConfig: { age: { type: 'number' } },
      getRowId: (row) => row.id,
    })

    expect(result.map((r) => r.id)).toEqual([1, 3])
  })

  it('TQU-20A: applyTableQuery는 1차 정렬 키가 동률일 때 1차 방향(asc/desc)과 무관하게 보조 ID를 항상 오름차순으로 고정한다', () => {
    const rows = [
      { id: 9003, age: 30 },
      { id: 9001, age: 30 },
      { id: 9002, age: 30 },
      { id: 9004, age: 20 },
    ]
    const config = {
      sortKey: 'age',
      sortConfig: { age: { type: 'number' } },
      getRowId: (row) => row.id,
    }

    const asc = applyTableQuery(rows, { ...config, sortDirection: 'asc' })
    const desc = applyTableQuery(rows, { ...config, sortDirection: 'desc' })

    expect(asc.map((r) => r.id)).toEqual([9004, 9001, 9002, 9003])
    expect(desc.map((r) => r.id)).toEqual([9001, 9002, 9003, 9004])
  })

  it('TQU-20B: applyTableQuery는 1차 키와 ID까지 모두 동률일 때 원본 배열 인덱스 오름차순으로 최종 tie-break한다', () => {
    const rows = [
      { id: null, age: 30, label: 'first' },
      { id: null, age: 30, label: 'second' },
      { id: null, age: 30, label: 'third' },
    ]

    const sorted = applyTableQuery(rows, {
      sortKey: 'age',
      sortDirection: 'desc',
      sortConfig: { age: { type: 'number' } },
      getRowId: (row) => row.id,
    })
    expect(sorted.map((r) => r.label)).toEqual(['first', 'second', 'third'])
  })

  it('TQU-21: applyTableQuery는 재귀 동결(Object.freeze)된 원본 배열 및 행 객체를 변이하지 않고 신규 배열을 반환한다', () => {
    const frozenRows = deepFreeze([
      { id: 2, name: '나비', age: 40 },
      { id: 1, name: '가나다', age: 20 },
    ])

    const sorted = applyTableQuery(frozenRows, {
      sortKey: 'age',
      sortDirection: 'asc',
      sortConfig: { age: { type: 'number' } },
      getRowId: (row) => row.id,
    })

    expect(sorted).not.toBe(frozenRows)
    expect(sorted.map((r) => r.id)).toEqual([1, 2])
    expect(frozenRows.map((r) => r.id)).toEqual([2, 1])
  })

  it('TQU-22A: applyTableQuery는 비배열 rows 입력 시 예외 없이 빈 배열을 반환한다', () => {
    expect(applyTableQuery(null, {})).toEqual([])
    expect(applyTableQuery(undefined, {})).toEqual([])
    expect(applyTableQuery('invalid', {})).toEqual([])
    expect(applyTableQuery({}, {})).toEqual([])
  })

  it('TQU-22B: applyTableQuery는 실제 행 배열에 미등록 또는 유보 sortKey(calculatedAmount) 입력 시 기본 id 오름차순으로 안전 폴백한다', () => {
    const rows = [
      { id: 30, calculatedAmount: 1000 },
      { id: 10, calculatedAmount: 9000 },
      { id: 20, calculatedAmount: 5000 },
    ]

    const fallbackDeferred = applyTableQuery(rows, {
      sortKey: 'calculatedAmount',
      sortDirection: 'desc',
      sortConfig: { quantity: { type: 'number' } },
      getRowId: (row) => row.id,
    })
    const fallbackUnknown = applyTableQuery(rows, {
      sortKey: 'nonexistent_key',
      sortDirection: 'desc',
      sortConfig: { quantity: { type: 'number' } },
      getRowId: (row) => row.id,
    })

    expect(fallbackDeferred.map((r) => r.id)).toEqual([10, 20, 30])
    expect(fallbackUnknown.map((r) => r.id)).toEqual([10, 20, 30])
  })
})
