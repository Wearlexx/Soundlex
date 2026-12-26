const fs = require('fs')
const path = require('path')
const ResEdit = require('resedit')

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return

  const productName = context.packager.appInfo.productFilename || 'Soundlex'
  const appName = context.packager.appInfo.productName || 'Soundlex'
  const rawVersion = context.packager.appInfo.version || '0.1.0'
  const parts = rawVersion.split('.').map((p) => Number.parseInt(p, 10) || 0)
  const [maj = 0, min = 1, patch = 0] = parts
  const fileVersionStr = `${maj}.${min}.${patch}.0`
  const productVersionStr = `${maj}.${min}.${patch}`

  let exePath = path.join(context.appOutDir, `${productName}.exe`)
  if (!fs.existsSync(exePath)) {
    const fallbackElectron = path.join(context.appOutDir, 'electron.exe')
    if (fs.existsSync(fallbackElectron)) {
      fs.renameSync(fallbackElectron, exePath)
    } else {
      console.warn(`[afterPack] Executable not found at ${exePath}`)
      return
    }
  }

  // Prune unused Chromium locales (keep only en-US and ru)
  try {
    const localesDir = path.join(context.appOutDir, 'locales')
    if (fs.existsSync(localesDir)) {
      let removed = 0
      for (const file of fs.readdirSync(localesDir)) {
        if (!file.endsWith('.pak')) continue
        if (file === 'en-US.pak' || file === 'ru.pak') continue
        fs.unlinkSync(path.join(localesDir, file))
        removed++
      }
      console.log(`[afterPack] Removed ${removed} unused Chromium locale files`)
    }
  } catch (err) {
    console.warn('[afterPack] Locale pruning failed:', err)
  }

  const exeData = fs.readFileSync(exePath)
  const exe = ResEdit.NtExecutable.from(exeData, { ignoreCert: true })
  const res = ResEdit.NtExecutableResource.from(exe)

  // Replace embedded icon with build/icon.ico
  const icoPath = path.resolve(context.packager.projectDir, 'build', 'icon.ico')
  if (fs.existsSync(icoPath)) {
    const icoData = fs.readFileSync(icoPath)
    const iconFile = ResEdit.Data.IconFile.from(icoData)
    const existingGroups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)
    const iconGroupId = existingGroups.length > 0 ? existingGroups[0].id : 1
    const iconLang = existingGroups.length > 0 ? existingGroups[0].lang : 1033

    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
      res.entries,
      iconGroupId,
      iconLang,
      iconFile.icons.map((item) => item.data)
    )
    console.log(`[afterPack] Embedded icon updated (group=${iconGroupId}, lang=${iconLang})`)
  } else {
    console.warn(`[afterPack] Icon not found at ${icoPath}`)
  }

  // Patch VersionInfo metadata so Task Manager & Explorer show "Soundlex" instead of "Electron"
  const viList = ResEdit.Resource.VersionInfo.fromEntries(res.entries)
  const vi = viList.length > 0 ? viList[0] : ResEdit.Resource.VersionInfo.createEmpty()

  const stringValues = {
    ProductName: appName,
    FileDescription: appName,
    InternalName: appName,
    OriginalFilename: `${productName}.exe`,
    CompanyName: appName,
    LegalCopyright: `Copyright © 2026 ${appName}`,
    FileVersion: fileVersionStr,
    ProductVersion: productVersionStr
  }

  const langs = vi.getAllLanguagesForStringValues()
  if (langs.length === 0) {
    langs.push({ lang: 1033, codepage: 1200 })
  } else if (!langs.some((l) => l.lang === 1033 && l.codepage === 1200)) {
    langs.push({ lang: 1033, codepage: 1200 })
  }

  for (const langInfo of langs) {
    vi.setStringValues(langInfo, stringValues, true)
  }

  vi.setFileVersion(maj, min, patch, 0, 1033)
  vi.setProductVersion(maj, min, patch, 0, 1033)
  vi.outputToResourceEntries(res.entries)

  res.outputResource(exe)
  const newBinary = exe.generate()
  fs.writeFileSync(exePath, Buffer.from(newBinary))
  console.log(`[afterPack] Patched PE metadata for ${path.basename(exePath)} -> ${appName} ${productVersionStr}`)
}
