import { vi } from 'vitest'

/**
 * 비동기 응답 완료 시점을 외부에서 결정론적으로 제어하기 위한 Deferred Promise 생성기
 *
 * @returns {{
 *   promise: Promise<unknown>,
 *   resolve: (value: unknown) => void,
 *   reject: (reason?: unknown) => void
 * }}
 */
export function createDeferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/**
 * 실제 운영 데이터와 명확히 구분되는 가상 시험 전용 사용자 및 데이터 픽스처
 */
export const MOCK_USERS = {
  authorized: {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'mock-authorized@test.invalid',
  },
  unauthorized: {
    id: '00000000-0000-4000-8000-000000000002',
    email: 'mock-unauthorized@test.invalid',
  },
}

/**
 * 가상 사용자 기반 Mock 세션 객체를 생성한다. (실제 JWT 미사용)
 *
 * @param {{ id: string, email: string }} user 가상 사용자 정보
 * @param {string} [tokenLabel='mock-token-1'] 가상 토큰 식별 라벨
 * @returns {{ access_token: string, user: { id: string, email: string } }}
 */
export function createMockSession(user, tokenLabel = 'mock-token-1') {
  return {
    access_token: tokenLabel,
    user: {
      id: user.id,
      email: user.email,
    },
  }
}

export const MOCK_FIXTURES = {
  customers: [
    {
      id: 9001,
      name: '[MOCK] 김시험',
      email: 'mock-c1@test.invalid',
      city: '서울',
      age: 31,
      created_at: '2026-01-10T01:00:00Z',
    },
    {
      id: 9002,
      name: '[MOCK] 이검증',
      email: 'mock-c2@test.invalid',
      city: '부산',
      age: 28,
      created_at: '2026-01-11T02:00:00Z',
    },
  ],
  customersLatest: [
    {
      id: 9099,
      name: '[MOCK] 최신응답고객',
      email: 'mock-latest@test.invalid',
      city: '대전',
      age: 40,
      created_at: '2026-02-01T00:00:00Z',
    },
  ],
  products: [
    {
      id: 8001,
      product_name: '[MOCK] 보안테스트키보드',
      price: 55000,
      stock: 12,
      created_at: '2026-01-15T03:00:00Z',
    },
    {
      id: 8002,
      product_name: '[MOCK] 검증모니터',
      price: 210000,
      stock: 4,
      created_at: '2026-01-16T04:00:00Z',
    },
  ],
  orders: [
    {
      id: 7001,
      customer_id: 9001,
      product_id: 8001,
      quantity: 2,
      ordered_at: '2026-01-20T05:00:00Z',
      customer: { name: '[MOCK] 김시험' },
      product: { product_name: '[MOCK] 보안테스트키보드', price: 55000 },
    },
    {
      id: 7002,
      customer_id: 9002,
      product_id: 8002,
      quantity: 1,
      ordered_at: '2026-01-21T06:00:00Z',
      customer: { name: '[MOCK] 이검증' },
      product: { product_name: '[MOCK] 검증모니터', price: 210000 },
    },
  ],
}

/**
 * 실제 Supabase Client 인터페이스를 모의하고,
 * 각 인증/테이블 쿼리의 완료 시점을 Deferred Promise로 제어하는 컨트롤러를 생성한다.
 */
export function createMockSupabaseController() {
  const authListeners = new Set()
  const pendingSelectRequests = []
  const pendingHeadRequests = []

  let getSessionHandler = async () => ({
    data: { session: null },
    error: null,
  })
  let signInHandler = async () => ({
    data: { session: null, user: null },
    error: { message: 'Mock signIn handler not configured' },
  })
  let signOutHandler = async () => ({ error: null })

  const getSessionMock = vi.fn(() => getSessionHandler())
  const signInWithPasswordMock = vi.fn((credentials) =>
    signInHandler(credentials),
  )
  const signOutMock = vi.fn(() => signOutHandler())

  const onAuthStateChangeMock = vi.fn((callback) => {
    authListeners.add(callback)
    return {
      data: {
        subscription: {
          unsubscribe: vi.fn(() => {
            authListeners.delete(callback)
          }),
        },
      },
    }
  })

  const fromMock = vi.fn((tableName) => ({
    select: vi.fn((columns, options) => {
      // V1.0 HEAD 건수 조회 경로: select('*', { count: 'exact', head: true })
      if (options && options.head === true) {
        const deferred = createDeferred()
        pendingHeadRequests.push({
          table: tableName,
          columns,
          options,
          deferred,
        })
        return deferred.promise
      }

      // V2.0 상세 레코드 조회 경로: select(...).order(...)
      return {
        order: vi.fn((orderColumn, orderOptions) => {
          const deferred = createDeferred()
          pendingSelectRequests.push({
            table: tableName,
            columns,
            orderColumn,
            orderOptions,
            deferred,
          })
          return deferred.promise
        }),
      }
    }),
  }))

  const supabase = {
    auth: {
      getSession: getSessionMock,
      onAuthStateChange: onAuthStateChangeMock,
      signInWithPassword: signInWithPasswordMock,
      signOut: signOutMock,
    },
    from: fromMock,
  }

  return {
    supabase,
    mocks: {
      getSession: getSessionMock,
      onAuthStateChange: onAuthStateChangeMock,
      signInWithPassword: signInWithPasswordMock,
      signOut: signOutMock,
      from: fromMock,
    },
    /**
     * 등록된 모든 onAuthStateChange 리스너에 인증 이벤트를 결정론적으로 발행한다.
     *
     * @param {'INITIAL_SESSION' | 'SIGNED_IN' | 'SIGNED_OUT' | 'TOKEN_REFRESHED'} event
     * @param {object | null} session
     */
    emitAuthEvent(event, session) {
      for (const listener of Array.from(authListeners)) {
        listener(event, session)
      }
    },
    getListenerCount() {
      return authListeners.size
    },
    setGetSessionHandler(handler) {
      getSessionHandler = handler
    },
    setSignInHandler(handler) {
      signInHandler = handler
    },
    setSignOutHandler(handler) {
      signOutHandler = handler
    },
    getPendingSelectRequests(tableName) {
      return tableName
        ? pendingSelectRequests.filter((req) => req.table === tableName)
        : pendingSelectRequests
    },
    getPendingHeadRequests(tableName) {
      return tableName
        ? pendingHeadRequests.filter((req) => req.table === tableName)
        : pendingHeadRequests
    },
    reset() {
      authListeners.clear()
      pendingSelectRequests.length = 0
      pendingHeadRequests.length = 0
      getSessionHandler = async () => ({
        data: { session: null },
        error: null,
      })
      signInHandler = async () => ({
        data: { session: null, user: null },
        error: { message: 'Mock signIn handler not configured' },
      })
      signOutHandler = async () => ({ error: null })
      getSessionMock.mockClear()
      onAuthStateChangeMock.mockClear()
      signInWithPasswordMock.mockClear()
      signOutMock.mockClear()
      fromMock.mockClear()
    },
  }
}
