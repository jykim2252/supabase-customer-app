import { useContext } from 'react'
import { AuthContext } from './AuthContext'

/**
 * AuthProvider가 제공하는 인증 상태, 액션 및 동기 보호 인터페이스를 소비하는 Custom Hook.
 *
 * @returns {object} 인증 컨텍스트 값
 * @throws {Error} AuthProvider 외부에서 호출된 경우 명확한 오류를 발생시킨다.
 */
export function useAuth() {
  const context = useContext(AuthContext)
  if (context === null || context === undefined) {
    throw new Error('useAuth는 AuthProvider 내부에서만 사용할 수 있습니다.')
  }
  return context
}
