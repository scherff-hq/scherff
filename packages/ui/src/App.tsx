import { HostContext } from './host'
import type { UiHost } from './host'
import type { AppDeps } from './session'
import { Boot } from './shell/Boot'
import { ToastProvider } from './shell/Toast'

export function ScherffApp({ host, deps }: { host: UiHost; deps?: AppDeps }): React.JSX.Element {
  return (
    <HostContext.Provider value={host}>
      <ToastProvider {...(deps?.schedule === undefined ? {} : { schedule: deps.schedule })}>
        <Boot host={host} {...(deps === undefined ? {} : { deps })} />
      </ToastProvider>
    </HostContext.Provider>
  )
}
