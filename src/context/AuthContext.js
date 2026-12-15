import { createContext } from 'react'

/**
 * 애플리케이션 전역 인증 및 세션 보호 상태를 공유하는 React Context 객체.
 * Provider 컴포넌트와 분리하여 react-refresh/only-export-components 규칙을 준수한다.
 */
export const AuthContext = createContext(null)
