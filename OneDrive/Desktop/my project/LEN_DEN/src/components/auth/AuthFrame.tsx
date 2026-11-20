import type { ReactNode } from 'react'
import { Brand } from '../Brand'

type AuthFrameProps = {
  title: string
  intro: string
  children: ReactNode
}

export function AuthFrame({ title, intro, children }: AuthFrameProps) {
  return (
    <main className="auth-page">
      <section aria-label="About LEN_DEN" className="auth-brand-panel">
        <Brand homeTo="/demo" />
        <div className="auth-brand-panel__content">
          <span className="auth-brand-panel__eyebrow">PERSONAL FINANCE, MADE CLEAR</span>
          <h2>Feel confident about every money conversation.</h2>
          <p>Keep shared obligations and personal finances clear, private, and easy to understand.</p>
          <div className="auth-brand-panel__highlights">
            <span>Private to your account</span>
            <span>Built for NPR</span>
            <span>Ready when offline</span>
          </div>
        </div>
        <p className="auth-brand-panel__tagline">A little more clarity, a lot less awkwardness.</p>
      </section>
      <section className="auth-main">
        <div className="auth-mobile-brand"><Brand homeTo="/demo" /></div>
        <div className="auth-card">
          <h1>{title}</h1>
          <p className="auth-card__intro">{intro}</p>
          {children}
        </div>
        <footer className="auth-footer">
          <span>Powered by <strong>Niten Yadav</strong></span>
          <span>A little more clarity, a lot less awkwardness.</span>
        </footer>
      </section>
    </main>
  )
}
