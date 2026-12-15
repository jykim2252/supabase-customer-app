import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../context/useAuth'
import { SessionUncertaintyBanner } from '../components/auth/SessionUncertaintyBanner'
import {
  EXPECTED_CRITERIA,
  buildResponseSummary,
  getAuthModeLabel,
  getOutcomeBadgeClass,
  runSecurityHeadTests,
} from '../services/securityTestService'

/**
 * 보안 시험(/security) 공개 페이지.
 * 기존 HEAD API 연결 시험, 6중 사전 동기 차단, 4중 응답 폐기 보호,
 * 세션 무효화 리스너 등록/해제 및 인증 불확실 복구 배너를 담당한다.
 * 페이지 진입 시 자동 HEAD 요청은 실행하지 않으며, 정상 비인증 HEAD 401/null을 허용한다.
 */
export function SecurityPage() {
  const {
    session,
    isAuthenticated,
    isAuthLoading,
    wasLoggedOut,
    isAuthBusy,
    isSessionUncertain,
    getCurrentSessionVersion,
    isAuthBusyNow,
    isSessionUncertainNow,
    registerInvalidationListener,
  } = useAuth()

  const [isTestingApi, setIsTestingApi] = useState(false)
  const [apiTestRun, setApiTestRun] = useState(null)
  const [apiResetNotice, setApiResetNotice] = useState('')

  const isPageMountedRef = useRef(true)
  const activeRequestIdRef = useRef(0)
  const hasApiResultsRef = useRef(false)
  const isTestingApiRef = useRef(false)

  /**
   * 인증 변경 또는 로그아웃 시작 시 진행 중인 이전 HEAD API 요청을 동기 무효화하고
   * 화면의 조회 결과를 초기화한다.
   */
  const invalidateApiState = useCallback(({ showNotice } = {}) => {
    activeRequestIdRef.current += 1

    const hadInFlightRequest = isTestingApiRef.current
    isTestingApiRef.current = false
    setIsTestingApi(false)

    const hadPreviousResults = hasApiResultsRef.current
    hasApiResultsRef.current = false
    setApiTestRun(null)

    if (showNotice && (hadPreviousResults || hadInFlightRequest)) {
      setApiResetNotice(
        '인증 세션이 변경되어 이전 조회 결과 및 진행 중이던 요청이 초기화되었습니다. 현재 세션으로 API 연결 시험 및 상세 조회를 다시 실행하세요.',
      )
    }
  }, [])

  useEffect(() => {
    isPageMountedRef.current = true
    const unsubscribe = registerInvalidationListener(invalidateApiState)

    return () => {
      isPageMountedRef.current = false
      activeRequestIdRef.current += 1
      isTestingApiRef.current = false
      unsubscribe()
    }
  }, [registerInvalidationListener, invalidateApiState])

  /**
   * 세 테이블에 대해 실제 Supabase API 연결 및 보안 시험을 명시적으로 실행한다.
   * RV-B-01 / FC-BF-03: 초기 확인 중, 인증 Busy 또는 인증 불확실 상태에서는 동기 차단한다.
   */
  const handleRunApiTest = async () => {
    if (
      isAuthLoading ||
      isTestingApiRef.current ||
      isTestingApi ||
      isAuthBusy ||
      isAuthBusyNow() ||
      isSessionUncertain ||
      isSessionUncertainNow()
    ) {
      return
    }

    const requestSessionVersion = getCurrentSessionVersion()
    const requestId = activeRequestIdRef.current + 1
    activeRequestIdRef.current = requestId

    const testedUserEmail = session?.user?.email ?? null
    const testedAuthMode = testedUserEmail
      ? 'authenticated'
      : wasLoggedOut
        ? 'logged_out'
        : 'anonymous'

    isTestingApiRef.current = true
    setIsTestingApi(true)
    setApiResetNotice('')

    const results = await runSecurityHeadTests()

    // 페이지 언마운트, 이전 세션, 이전 요청 또는 인증 불확실 진입 이후의 늦은 응답 전면 폐기
    if (
      !isPageMountedRef.current ||
      getCurrentSessionVersion() !== requestSessionVersion ||
      activeRequestIdRef.current !== requestId ||
      isSessionUncertainNow()
    ) {
      return
    }

    hasApiResultsRef.current = true
    isTestingApiRef.current = false
    setApiTestRun({
      executedAt: new Date().toLocaleTimeString('ko-KR', {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      authMode: testedAuthMode,
      userEmail: testedUserEmail,
      results,
    })
    setIsTestingApi(false)
  }

  const responseSummary = buildResponseSummary(apiTestRun)

  return (
    <div className="page-stack">
      <section className="panel-card" aria-labelledby="api-test-section-title">
        <div className="api-toolbar">
          <div className="panel-title-group">
            <h2 id="api-test-section-title" className="panel-title">
              API 연결 시험 (실제 Supabase 응답)
            </h2>
            <p className="panel-description">
              <code>{"select('*', { count: 'exact', head: true })"}</code>{' '}
              방식으로 3개 테이블을 조회합니다. 비로그인 상태에서도 실행할 수
              있습니다.
            </p>
          </div>

          <button
            type="button"
            className="btn btn--primary"
            onClick={handleRunApiTest}
            disabled={
              isAuthLoading || isTestingApi || isAuthBusy || isSessionUncertain
            }
          >
            {isTestingApi ? 'API 연결 시험 진행 중...' : 'API 연결 시험 실행'}
          </button>
        </div>

        {isAuthLoading && (
          <div className="empty-result-box" role="status" aria-live="polite">
            <strong>로그인 세션을 확인하고 있습니다...</strong>
            <span>세션 확인이 완료된 뒤 API 연결 시험을 실행할 수 있습니다.</span>
          </div>
        )}

        {!isAuthLoading && isSessionUncertain && (
          <SessionUncertaintyBanner
            variant={isAuthenticated ? 'detail-locked' : 'anonymous-recovery'}
          />
        )}

        {apiResetNotice && (
          <div
            className="feedback-banner feedback-banner--info"
            role="status"
            aria-live="polite"
          >
            <div className="feedback-banner__header">
              <span className="feedback-banner__title">
                이전 조회 결과 초기화
              </span>
            </div>
            <p className="feedback-banner__message">{apiResetNotice}</p>
          </div>
        )}

        {responseSummary && (
          <div
            className={`feedback-banner feedback-banner--${responseSummary.type}`}
            role="status"
            aria-live="polite"
          >
            <div className="feedback-banner__header">
              <span
                className={`status-badge status-badge--${responseSummary.type}`}
              >
                {responseSummary.badge}
              </span>
              <span className="feedback-banner__title">
                {responseSummary.title}
              </span>
            </div>
            <p className="feedback-banner__message">
              {responseSummary.message}
            </p>
          </div>
        )}

        {apiTestRun ? (
          <>
            <div className="api-meta-bar">
              <span>
                시험 시각: <strong>{apiTestRun.executedAt}</strong>
              </span>
              <span>
                시험 당시 인증 상태:{' '}
                <strong>{getAuthModeLabel(apiTestRun.authMode)}</strong>
              </span>
              <span>
                시험 계정:{' '}
                <strong>{apiTestRun.userEmail ?? '비로그인 (익명)'}</strong>
              </span>
            </div>

            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">테이블명</th>
                    <th scope="col">실제 접근 결과</th>
                    <th scope="col">조회 건수 (count)</th>
                    <th scope="col">HTTP 상태 코드</th>
                    <th scope="col">오류 코드</th>
                    <th scope="col">실제 응답 상세</th>
                  </tr>
                </thead>
                <tbody>
                  {apiTestRun.results.map((item) => (
                    <tr key={item.table}>
                      <td>
                        <div className="table-name-cell">
                          <code>{item.table}</code>
                          <span className="table-name-korean">
                            {item.label}
                          </span>
                        </div>
                      </td>
                      <td>
                        <span className={getOutcomeBadgeClass(item.outcome)}>
                          {item.outcomeLabel}
                        </span>
                      </td>
                      <td className="count-value">
                        {typeof item.count === 'number'
                          ? `${item.count}건`
                          : '없음 (null)'}
                      </td>
                      <td className="mono-value">
                        {typeof item.status === 'number' ? item.status : '-'}
                      </td>
                      <td className="mono-value">{item.errorCode}</td>
                      <td className="detail-message">{item.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="empty-result-box">
            <strong>
              {isTestingApi
                ? 'Supabase API에서 3개 테이블의 응답을 조회하고 있습니다...'
                : '실제 API 응답 결과가 아직 없습니다.'}
            </strong>
            <span>
              {isTestingApi
                ? '응답이 완료되면 테이블별 조회 건수, HTTP 상태 코드 및 오류 코드가 표시됩니다.'
                : '우측 상단의 "API 연결 시험 실행" 버튼을 눌러 현재 세션 기준의 실제 API 응답을 확인하세요.'}
            </span>
          </div>
        )}
      </section>

      <section
        className="panel-card"
        aria-labelledby="criteria-section-title"
      >
        <div className="panel-header">
          <div className="panel-title-group">
            <h2 id="criteria-section-title" className="panel-title">
              보안 시험 합격 기준 (예상 결과)
            </h2>
            <p className="panel-description">
              아래 표는 시나리오별 예상 기준이며, 실제 API 조회 결과는 상단
              영역에 별도로 표시됩니다.
            </p>
          </div>
          <span className="status-badge status-badge--neutral">참고 기준</span>
        </div>

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">시험 시나리오</th>
                <th scope="col">customers_practice</th>
                <th scope="col">products_practice</th>
                <th scope="col">orders_practice</th>
              </tr>
            </thead>
            <tbody>
              {EXPECTED_CRITERIA.map((row) => {
                const isCurrentRow =
                  (!isAuthenticated &&
                    !wasLoggedOut &&
                    row.id === 'anonymous') ||
                  (!isAuthenticated && wasLoggedOut && row.id === 'logged_out')

                return (
                  <tr
                    key={row.id}
                    className={isCurrentRow ? 'criteria-row--active' : ''}
                  >
                    <td>
                      <strong>{row.scenario}</strong>
                    </td>
                    <td>{row.customers}</td>
                    <td>{row.products}</td>
                    <td>{row.orders}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <p className="criteria-note">
          <strong>구분 안내:</strong> 예상 기준 데이터는 시험 판정 참고용으로만
          제공되며, 실제 API 응답 표에는 오직 Supabase 서버가 반환한 실시간 응답
          값만 출력됩니다.
        </p>
      </section>
    </div>
  )
}
