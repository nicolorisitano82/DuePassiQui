import { Component, type ErrorInfo, type ReactNode } from 'react'
import { tr } from '../i18n'

/**
 * Contenitore di errore: se una parte dell'interfaccia va in errore, al suo posto compare un
 * avviso con "Riprova" invece della pagina bianca. La sessione (identità, chat, connessioni) vive
 * fuori da React, quindi riprovare non perde nulla.
 *
 * - `area`: sezione dello schermo (tab, chat): avviso al suo posto.
 * - `silent`: livelli sovrapposti (avvisi, chiamate): spariscono e riprovano da soli dopo poco.
 * - senza area né silent: tutta l'app, con anche "Ricarica".
 * `resetKey`: quando cambia (altra chat, altra tab) il contenitore riprova da solo.
 */
type Props = {
  children: ReactNode
  area?: boolean
  silent?: boolean
  resetKey?: unknown
  onBack?: () => void
}
type State = { error: Error | null; key: unknown }

const RETRY_SILENT_MS = 3_000

export class Guard extends Component<Props, State> {
  state: State = { error: null, key: this.props.resetKey }
  private timer: ReturnType<typeof setTimeout> | undefined

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.key ? { key: props.resetKey, error: null } : null
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[DuePassiQui] errore nell’interfaccia', error, info.componentStack)
    if (this.props.silent) {
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.retry(), RETRY_SILENT_MS)
    }
  }

  componentWillUnmount() {
    clearTimeout(this.timer)
  }

  retry = () => this.setState({ error: null })

  render() {
    if (!this.state.error) return this.props.children
    if (this.props.silent) return null
    const T = tr().crash
    if (this.props.area) {
      return (
        <div className="crash area" role="alert">
          <p className="crash-title">{T.title}</p>
          <p className="muted small">{T.text}</p>
          <div className="crash-actions">
            <button className="primary" onClick={this.retry}>{T.retry}</button>
            {this.props.onBack && <button onClick={this.props.onBack}>{T.back}</button>}
          </div>
        </div>
      )
    }
    return (
      <div className="crash full" role="alert">
        <p className="crash-title">{T.title}</p>
        <p className="muted small">{T.text}</p>
        <div className="crash-actions">
          <button className="primary" onClick={this.retry}>{T.retry}</button>
          <button onClick={() => location.reload()}>{T.reload}</button>
        </div>
      </div>
    )
  }
}
