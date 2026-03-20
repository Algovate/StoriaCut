const channel = process.env.LTX_BUILD_CHANNEL || 'release'
const isTestChannel = channel === 'test'

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.lightricks.storia-cut',
  productName: 'StoriaCut',
  copyright: 'Copyright © 2026 Lightricks',

  directories: {
    output: 'release',
    buildResources: 'resources',
  },

  files: [
    'dist/**/*',
    'dist-electron/**/*',
    'package.json',
    'LICENSE.txt',
    'NOTICES.md',
    '!**/*.map',
  ],

  asarUnpack: [
    'dist/splash/**',
  ],

  extraResources: [
    {
      from: 'backend',
      to: 'backend',
      filter: [
        '**/*.py',
        'pyproject.toml',
        '!**/__pycache__/**',
        '!**/*.pyc',
        '!.venv/**',
        '!outputs/**',
        '!models/**',
        '!tests/**',
      ],
    },
    {
      from: 'python-deps-hash.txt',
      to: 'python-deps-hash.txt',
    },
  ],

  win: {
    target: [
      {
        target: 'nsis',
        arch: ['x64'],
      },
    ],
    icon: 'resources/icon.ico',
    artifactName: '${productName}-Setup.${ext}',
    azureSignOptions: {
      publisherName: 'Lightricks Ltd',
      endpoint: 'https://eus.codesigning.azure.net/',
      certificateProfileName: 'ltx-desktop-trusted',
      codeSigningAccountName: 'ltx-trusted',
      excludeEnvironmentCredential: true,
    },
  },

  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    include: 'resources/installer.nsh',
    installerIcon: 'resources/icon.ico',
    uninstallerIcon: 'resources/icon.ico',
    installerHeaderIcon: 'resources/icon.ico',
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'StoriaCut',
  },

  mac: {
    hardenedRuntime: !isTestChannel,
    entitlements: 'resources/entitlements.mac.plist',
    entitlementsInherit: 'resources/entitlements.mac.plist',
    notarize: !isTestChannel,
    signIgnore: [
      '/python/.*\\.(py|pyc|pyi|pxd|pyx|h|hpp|cpp|c|cuh|cu|tcl|txt|json|yaml|yml|toml|cfg|md|rst|html|css|enc|msg|cmake|gif|png|jpg|svg|xml|jinja|typed|al)$',
      '/python/.*\\.dist-info/',
    ],
    extraResources: [
      {
        from: 'python-embed',
        to: 'python',
        filter: ['**/*', '!__pycache__/**', '!*.pyc'],
      },
    ],
    target: [
      {
        target: 'dmg',
        arch: ['arm64'],
      },
    ],
    icon: 'resources/icon.icns',
    category: 'public.app-category.video',
    artifactName: '${productName}-${arch}.${ext}',
  },

  dmg: {
    contents: [
      { x: 130, y: 220 },
      { x: 410, y: 220, type: 'link', path: '/Applications' },
    ],
  },

  publish: {
    provider: 'github',
    owner: 'Lightricks',
    repo: 'storia-cut',
  },
}
