import { useEffect, useState } from 'react'
import { Check, Download, RefreshCw, WifiOff, X } from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

const INSTALL_DISMISSED_KEY = 'len-den-pwa-install-dismissed'

function isStandalone() {
  const navigatorWithStandalone = navigator as Navigator & { standalone?: boolean }
  const displayMode = typeof window.matchMedia === 'function'
    && window.matchMedia('(display-mode: standalone)').matches
  return displayMode || navigatorWithStandalone.standalone === true
}

function isIosDevice() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

function isChromiumDevice() {
  return /android|chrome|edg\//i.test(navigator.userAgent)
}

function readInstallDismissal() {
  try {
    return window.localStorage.getItem(INSTALL_DISMISSED_KEY) === 'true'
  } catch (error) {
    console.error('LEN_DEN could not read installation preferences.', error)
    return false
  }
}

export function PwaExperience() {
  const { user } = useAuth()
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null)
  const [installed, setInstalled] = useState(isStandalone)
  const [offline, setOffline] = useState(() => !navigator.onLine)
  const [offlineDismissed, setOfflineDismissed] = useState(false)
  const [installDismissed, setInstallDismissed] = useState(readInstallDismissal)
  const [showInstructions, setShowInstructions] = useState(false)
  const [installError, setInstallError] = useState<string | null>(null)
  const [registrationError, setRegistrationError] = useState<string | null>(null)
  const [updateError, setUpdateError] = useState<string | null>(null)
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null)
  const [offlineReady, setOfflineReady] = useState(false)
  const [syncingUserId, setSyncingUserId] = useState<string | null>(null)
  const isSyncing = user?.id === syncingUserId

  useEffect(() => {
    const handleOnline = () => {
      setOffline(false)
      setOfflineDismissed(false)
    }
    const handleOffline = () => {
      setOffline(true)
      setOfflineDismissed(false)
    }
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  useEffect(() => {
    const handleSyncState = (event: Event) => {
      const state = (event as CustomEvent<{ userId: string; phase: string }>).detail
      if (!state || typeof state.userId !== 'string') return
      setSyncingUserId((current) => (
        state.phase === 'syncing'
          ? state.userId
          : current === state.userId ? null : current
      ))
    }
    window.addEventListener('len-den-sync-state', handleSyncState)
    return () => window.removeEventListener('len-den-sync-state', handleSyncState)
  }, [])

  useEffect(() => {
    if (import.meta.env.DEV) return
    let active = true
    let registration: ServiceWorkerRegistration | null = null
    let hadController = Boolean(navigator.serviceWorker?.controller)
    const trackedWorkers = new Map<ServiceWorker, () => void>()

    const trackInstallingWorker = (worker: ServiceWorker | null) => {
      if (!worker || trackedWorkers.has(worker)) return
      const handleStateChange = () => {
        if (!active) return
        if (worker.state === 'installed') {
          if (navigator.serviceWorker.controller) setWaitingWorker(worker)
          else setOfflineReady(true)
        } else if (worker.state === 'redundant') {
          setRegistrationError('Offline app-shell caching did not complete. LEN_DEN can still be used online.')
        }
      }
      trackedWorkers.set(worker, handleStateChange)
      worker.addEventListener('statechange', handleStateChange)
      handleStateChange()
    }

    const handleUpdateFound = () => trackInstallingWorker(registration?.installing ?? null)
    const handleControllerChange = () => {
      setWaitingWorker(null)
      if (hadController) window.location.reload()
      hadController = true
    }
    const handleServiceWorkerMessage = (event: MessageEvent<unknown>) => {
      const message = event.data
      if (
        typeof message === 'object'
        && message !== null
        && 'type' in message
        && message.type === 'LEN_DEN_UPDATE_FAILED'
      ) {
        setUpdateError('The update could not be activated. Your current app and local data are unchanged; try again later.')
      }
    }

    if (!('serviceWorker' in navigator)) {
      setRegistrationError('This browser does not support offline app-shell features. LEN_DEN can still be used online.')
    } else {
      navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange)
      navigator.serviceWorker.addEventListener('message', handleServiceWorkerMessage)
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).then((nextRegistration) => {
        if (!active) return
        registration = nextRegistration
        registration.addEventListener('updatefound', handleUpdateFound)
        if (registration.waiting && navigator.serviceWorker.controller) {
          setWaitingWorker(registration.waiting)
        }
        trackInstallingWorker(registration.installing)
      }).catch((error: unknown) => {
        console.error('LEN_DEN could not register its service worker.', error)
        if (active) {
          setRegistrationError('Offline app-shell and installation features are unavailable. LEN_DEN can still be used online.')
        }
      })
    }

    const handleInstallPrompt = (event: Event) => {
      event.preventDefault()
      setInstallPrompt(event as InstallPromptEvent)
    }
    const handleInstalled = () => {
      setInstalled(true)
      setInstallPrompt(null)
      setInstallDismissed(true)
      try {
        window.localStorage.removeItem(INSTALL_DISMISSED_KEY)
      } catch (error) {
        console.error('LEN_DEN could not update installation preferences.', error)
      }
    }

    window.addEventListener('beforeinstallprompt', handleInstallPrompt)
    window.addEventListener('appinstalled', handleInstalled)
    return () => {
      active = false
      registration?.removeEventListener('updatefound', handleUpdateFound)
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange)
        navigator.serviceWorker.removeEventListener('message', handleServiceWorkerMessage)
      }
      for (const [worker, listener] of trackedWorkers) worker.removeEventListener('statechange', listener)
      window.removeEventListener('beforeinstallprompt', handleInstallPrompt)
      window.removeEventListener('appinstalled', handleInstalled)
    }
  }, [])

  useEffect(() => {
    let active = true
    fetch('/manifest.webmanifest', { cache: 'no-store' }).then(async (response) => {
      if (!response.ok) throw new Error(`Manifest request returned HTTP ${response.status}.`)
      const manifest: unknown = await response.json()
      if (
        typeof manifest !== 'object'
        || manifest === null
        || !('name' in manifest)
        || !('start_url' in manifest)
        || !('icons' in manifest)
      ) {
        throw new Error('The web app manifest is missing required fields.')
      }
    }).catch((error: unknown) => {
      console.error('LEN_DEN could not load its web app manifest.', error)
      if (active) setRegistrationError('Installation details could not be loaded. LEN_DEN remains available in this browser.')
    })
    return () => { active = false }
  }, [])

  const dismissInstall = () => {
    setInstallDismissed(true)
    try {
      window.localStorage.setItem(INSTALL_DISMISSED_KEY, 'true')
    } catch (error) {
      console.error('LEN_DEN could not save installation preferences.', error)
    }
  }

  const install = async () => {
    setInstallError(null)
    if (!installPrompt) {
      setShowInstructions((visible) => !visible)
      return
    }
    try {
      await installPrompt.prompt()
      const choice = await installPrompt.userChoice
      setInstallPrompt(null)
      if (choice.outcome === 'dismissed') dismissInstall()
    } catch (error) {
      console.error('LEN_DEN could not open the browser installation prompt.', error)
      setInstallError('The browser could not open its installation prompt. Use the browser menu to install LEN_DEN.')
      setInstallPrompt(null)
      setShowInstructions(true)
    }
  }

  const update = () => {
    setUpdateError(null)
    try {
      if (isSyncing) {
        setUpdateError('Wait for the current synchronization to finish before updating LEN_DEN.')
        return
      }
      if (!waitingWorker) {
        setUpdateError('The update is no longer waiting. Reload LEN_DEN to check again.')
        return
      }
      waitingWorker.postMessage({ type: 'LEN_DEN_ACTIVATE_UPDATE' })
    } catch (error) {
      console.error('LEN_DEN could not activate the available update.', error)
      setUpdateError('The update could not be installed. Your current app and local data are unchanged; try again later.')
    }
  }

  const canShowInstall = import.meta.env.PROD
    && !installed
    && !installDismissed
    && (Boolean(installPrompt) || isIosDevice() || isChromiumDevice())
  const hasNotice = (offline && !offlineDismissed) || canShowInstall || Boolean(waitingWorker) || offlineReady || registrationError

  if (!hasNotice) return null

  return (
    <aside aria-label="LEN_DEN app notifications" className="pwa-notices">
      {offline && !offlineDismissed && (
        <section className="pwa-notice pwa-notice--offline" aria-label="Offline status" role="status">
          <div className="pwa-notice__heading">
            <WifiOff aria-hidden="true" size={17} />
            <strong>Offline</strong>
            <button
              aria-label="Dismiss offline message"
              className="pwa-notice__close"
              onClick={() => setOfflineDismissed(true)}
              type="button"
            >
              <X aria-hidden="true" size={16} />
            </button>
          </div>
          <p>Changes are saved on this device while you are offline and will synchronize automatically when you reconnect.</p>
        </section>
      )}
      {canShowInstall && (
        <section className="pwa-notice" aria-label="Install LEN_DEN">
          <div className="pwa-notice__heading">
            <Download aria-hidden="true" size={17} />
            <strong>Keep LEN_DEN close</strong>
            <button aria-label="Dismiss install suggestion" className="pwa-notice__close" onClick={dismissInstall} type="button">
              <X aria-hidden="true" size={16} />
            </button>
          </div>
          <p>Install LEN_DEN for a standalone app experience and offline access to the app shell.</p>
          {installError && <p className="pwa-notice__error" role="alert">{installError}</p>}
          <button className="pwa-notice__action" onClick={() => void install()} type="button">
            {installPrompt ? 'Install app' : showInstructions ? 'Hide instructions' : 'How to install'}
          </button>
          {showInstructions && (
            <p className="pwa-notice__instructions" role="status">
              {isIosDevice()
                ? 'In Safari, tap Share, then Add to Home Screen.'
                : 'Open the browser menu and choose Install LEN_DEN or Add to Home screen.'}
            </p>
          )}
        </section>
      )}
      {waitingWorker && (
        <section className="pwa-notice pwa-notice--update" aria-label="Application update available">
          <div className="pwa-notice__heading">
            <RefreshCw aria-hidden="true" size={17} />
            <strong>Update available</strong>
          </div>
          <p>A newer version of LEN_DEN is ready. Your local records are kept on this device.</p>
          {updateError && <p className="pwa-notice__error" role="alert">{updateError}</p>}
          <button
            className="pwa-notice__action"
            disabled={isSyncing}
            onClick={update}
            type="button"
          >
            Update now
          </button>
          {user && isSyncing && (
            <p className="pwa-notice__instructions" role="status">
              Updating is paused while this account is synchronizing changes.
            </p>
          )}
        </section>
      )}
      {offlineReady && (
        <section className="pwa-notice pwa-notice--ready" aria-label="Offline app ready" role="status">
          <div className="pwa-notice__heading">
            <Check aria-hidden="true" size={17} />
            <strong>Offline app shell ready</strong>
            <button aria-label="Dismiss offline ready message" className="pwa-notice__close" onClick={() => setOfflineReady(false)} type="button">
              <X aria-hidden="true" size={16} />
            </button>
          </div>
          <p>LEN_DEN is ready to open offline. Your saved local records stay on this device and synchronize when you reconnect.</p>
        </section>
      )}
      {registrationError && (
        <section className="pwa-notice pwa-notice--error" aria-label="PWA feature unavailable" role="status">
          <div className="pwa-notice__heading">
            <strong>PWA features unavailable</strong>
            <button aria-label="Dismiss PWA message" className="pwa-notice__close" onClick={() => setRegistrationError(null)} type="button">
              <X aria-hidden="true" size={16} />
            </button>
          </div>
          <p>{registrationError}</p>
        </section>
      )}
    </aside>
  )
}
