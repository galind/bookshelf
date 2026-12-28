import { useEffect, useRef, useState } from 'react'

export function Scanner({ finish }: { finish: (isbn?: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const element = video.current!
    let stream: MediaStream | undefined
    let stopped = false
    let timer: number
    function release() {
      stopped = true
      window.clearTimeout(timer)
      stream?.getTracks().forEach((track) => track.stop())
      element.srcObject = null
    }
    function fail(text: string) {
      release()
      setError(text)
    }
    function visibility() {
      if (document.hidden) fail('Camera stopped while Bookshelf was in the background.')
    }
    async function start() {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        fail('Scanning needs a camera and HTTPS or localhost. Type the ISBN instead.')
        return
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
          audio: false,
        })
        if (stopped) {
          release()
          return
        }
        element.srcObject = stream
        const [, decoder] = await Promise.all([element.play(), import('./decode.ts')])
        const decode = decoder.makeDecoder()
        const expires = Date.now() + 25_000
        function scan() {
          if (stopped) return
          if (Date.now() > expires)
            return fail('No ISBN found. Try again in better light or type the ISBN.')
          try {
            const isbn = decode(element)
            if (isbn) {
              release()
              finish(isbn)
              return
            }
          } catch {
            return fail('Could not read the camera. Enter the ISBN instead.')
          }
          timer = window.setTimeout(scan, 175)
        }
        scan()
      } catch (e) {
        if (!stopped)
          fail(
            e instanceof DOMException && e.name === 'NotAllowedError'
              ? 'Camera access was denied. You can still type the ISBN.'
              : 'No camera available. Enter the ISBN instead.',
          )
      }
    }
    void start()
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', release)
    return () => {
      release()
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', release)
    }
  }, [finish])
  return (
    <div className="scanner">
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <>
          <video ref={video} playsInline muted aria-label="Live barcode preview" />
          <p>Center the barcode horizontally. Only the ISBN goes to Open Library.</p>
        </>
      )}
      <button className="secondary" onClick={() => finish()}>
        {error ? 'Enter ISBN' : 'Stop scanning'}
      </button>
    </div>
  )
}
