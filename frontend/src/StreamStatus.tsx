import {useEffect, useState} from 'react'
import {useQueryClient} from '@tanstack/react-query'

type Connection = 'Connecting' | 'Live feed' | 'Polling' | 'Offline'
const livePaths = /^(?:risk|transactions|cases|analytics)(?:[/?]|$)/

export function StreamStatus() {
  const client = useQueryClient()
  const [connection, setConnection] = useState<Connection>('Connecting')

  useEffect(() => {
    let stream: EventSource | undefined
    let watchdog: number | undefined
    let retry: number | undefined
    let failures = 0

    function stop() {
      stream?.close()
      stream = undefined
      window.clearTimeout(watchdog)
      window.clearTimeout(retry)
    }

    function polling() {
      stop()
      if (!navigator.onLine) {
        setConnection('Offline')
        return
      }
      setConnection('Polling')
      retry = window.setTimeout(connect, Math.min(30_000, 2_000 * 2 ** Math.min(failures++, 4)))
    }

    function pulse() {
      window.clearTimeout(watchdog)
      watchdog = window.setTimeout(polling, 25_000)
      failures = 0
      setConnection('Live feed')
    }

    function refresh() {
      pulse()
      void client.invalidateQueries({
        type: 'active',
        predicate: query => livePaths.test(String(query.queryKey[0])),
      }, {cancelRefetch: false})
    }

    function connect() {
      stop()
      if (!navigator.onLine) {
        setConnection('Offline')
        return
      }
      if (!window.EventSource) {
        setConnection('Polling')
        return
      }
      stream = new EventSource('/api/stream')
      stream.addEventListener('connected', refresh)
      stream.addEventListener('heartbeat', pulse)
      stream.addEventListener('ledger', refresh)
      stream.onerror = polling
      watchdog = window.setTimeout(polling, 25_000)
    }

    function online() {
      setConnection('Connecting')
      connect()
    }

    connect()
    window.addEventListener('online', online)
    window.addEventListener('offline', polling)
    return () => {
      stop()
      window.removeEventListener('online', online)
      window.removeEventListener('offline', polling)
    }
  }, [client])

  return <span className="env" data-live={connection === 'Live feed'} role="status">
    <i aria-hidden="true"/>{connection}
  </span>
}
