import { useOpml } from '@flugpost/app/feeds'
import { t } from '@flugpost/app/language'
import { mailWindow } from '@flugpost/app/mail'
import { Download, Ellipsis, Mail, PackagePlus, Upload } from 'lucide-react'
import { pickFile, saveFile } from '../ui/index.tsx'
import { Menu, type MenuEntry } from '../ui/menu.tsx'
import { PackagesDialog, usePackageFile } from './Packages.tsx'

export const useOpmlFiles = () =>
  useOpml(
    () => pickFile('.opml,.xml,text/xml,application/xml'),
    (name, text) => saveFile(name, text, 'text/x-opml'),
  )

/** What can be done with all feeds. `first` comes before the rest. */
export function FeedsMenu({
  label = t('Import and export'),
  className,
  first = [],
}: {
  label?: string
  className?: string
  first?: MenuEntry[]
}) {
  const opml = useOpmlFiles()
  const packages = usePackageFile()
  return (
    <>
      <Menu
        label={label}
        className={className}
        trigger={<Ellipsis className="size-5" />}
        items={[
          ...first,
          {
            label: t('Follow emails'),
            hint: t('Such as newsletters, from your mailbox'),
            icon: <Mail />,
            run: () => mailWindow.set({}),
          },
          'line',
          {
            label: t('Import feeds'),
            hint: t('From another reader, as an OPML file'),
            icon: <Upload />,
            run: () => void opml.load(),
          },
          {
            label: t('Export feeds'),
            hint: t('For another reader, as an OPML file'),
            icon: <Download />,
            run: () => void opml.save(),
          },
          'line',
          {
            label: t('Follow the packages of a project'),
            hint: t('For developers: package.json, SBOM …'),
            icon: <PackagePlus />,
            run: () => void packages.load(),
          },
        ]}
      />
      <PackagesDialog packages={packages} />
    </>
  )
}
