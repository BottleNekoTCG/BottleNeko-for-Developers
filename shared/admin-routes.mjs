export const adminRoutes = {
  overview: '/admin',
  applications: '/admin/applications',
  tokens: '/admin/tokens',
  usage: '/admin/usage',
}

export function adminSection(pathname, hash = '') {
  const legacySection = hash.slice(1)
  if (pathname === adminRoutes.overview && Object.hasOwn(adminRoutes, legacySection)) return legacySection
  return Object.keys(adminRoutes).find((section) => adminRoutes[section] === pathname)
}
