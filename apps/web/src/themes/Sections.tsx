import type { HomeModel, PlacedSection } from '@flugpost/app/home'
import { t } from '@flugpost/app/language'
import { pathOf } from '../app/router.ts'
import { cx } from '../ui/index.tsx'
import { Story } from './parts.tsx'

/** The folders that someone gave a place on the front page, each with its first unread stories. */
export function Sections({
  home,
  sections,
  panel,
}: {
  home: HomeModel
  sections: PlacedSection[]
  /** The class of the panel that a theme puts around each of them. */
  panel?: string
}) {
  if (sections.length === 0) return null
  return (
    <div className="sections">
      {sections.map(({ id, name, articles, isAbove }) => {
        const path = pathOf({ view: 'folder', id })
        return (
          <section key={id} className={cx('section', panel)} aria-label={name}>
            <div className="section-head">
              <h2 className="head section-title">
                <a href={path}>{name}</a>
              </h2>
              {articles.length > 0 ? (
                <a href={path} className="section-more">
                  {t('Show all')}
                </a>
              ) : (
                <span className="section-more">{t(isAbove ? 'See above' : 'All read')}</span>
              )}
            </div>
            {articles.length > 0 && (
              <div className="section-stories">
                {articles.map((article) => (
                  <Story key={article.id} article={article} home={home} look="brief" />
                ))}
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}
