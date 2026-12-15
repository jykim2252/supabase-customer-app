import { supabase } from '../lib/supabaseClient'
import { normalizeQueryError } from '../utils/formatters'

/**
 * customers_practice 테이블에서 실제 고객 레코드를 명시적 컬럼으로 조회한다.
 *
 * @returns {Promise<{
 *   data: Array<{
 *     id: string | number,
 *     name: string | null,
 *     email: string | null,
 *     city: string | null,
 *     age: number | null,
 *     created_at: string | null
 *   }>,
 *   error: { message: string, code: string | null, status: number | null } | null,
 *   status: number | null
 * }>}
 */
export async function fetchCustomers() {
  try {
    const { data, error, status } = await supabase
      .from('customers_practice')
      .select('id, name, email, city, age, created_at')
      .order('id', { ascending: true })

    if (error || (typeof status === 'number' && status >= 400)) {
      return {
        data: [],
        error: normalizeQueryError(error, status),
        status: typeof status === 'number' ? status : null,
      }
    }

    return {
      data: Array.isArray(data) ? data : [],
      error: null,
      status: typeof status === 'number' ? status : 200,
    }
  } catch (err) {
    return {
      data: [],
      error: normalizeQueryError(err, null),
      status: null,
    }
  }
}
