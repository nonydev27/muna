import './MaintenancePage.css'

export default function MaintenancePage({
  title = 'Muna is getting an upgrade',
  message = 'We’re moving Muna to a faster, more reliable home. Your account, assessments and progress are safe, and nothing needs to be done on your side. Sign-in will be back shortly. Thank you for your patience.',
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
