import { useEffect } from 'react'
import { LOGIN_LINK_COMMAND, ui } from '@scherff/client'
import { useSession } from '../session'

export function Login(): React.JSX.Element {
  const { host } = useSession()
  useEffect(() => {
    document.title = ui('login.title')
  }, [])
  return (
    <form action={`${host.hub.origin}/login`} className="login" data-testid="login" method="post">
      <h1>{ui('login.title')}</h1>
      <input autoComplete="current-password" name="password" placeholder={ui('login.password')} required type="password" />
      <button type="submit">{ui('login.submit')}</button>
      <p>
        {ui('login.no_password_before')} <code>{LOGIN_LINK_COMMAND}</code> {ui('login.no_password_after')}
      </p>
    </form>
  )
}
