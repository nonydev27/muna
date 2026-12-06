import './MaintenancePage.css'

export default function MaintenancePage({
  title = 'This page is undergoing maintenance',
  message = 'We’re working to bring it back. Please check again later.',
  homeHref = '/',
}) {
  return (
    <main className="maintenance-page">
      <section className="maintenance-page__card" aria-labelledby="maintenance-heading">
        <div className="maintenance-page__orbit" aria-hidden="true">
          <span className="maintenance-page__ring" />
          <span className="maintenance-page__ring" />
          <img className="maintenance-page__core" src="/favicon.svg" width="48" height="48" alt="" />
        </div>
        <h1 id="maintenance-heading">{title}</h1>
        <p>{message}</p>
        <a href={homeHref}>Back to home</a>
      </section>
    </main>
  )
}
