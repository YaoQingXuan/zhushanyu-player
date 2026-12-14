/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './src/renderer/index.html',
    './src/renderer/src/**/*.{js,ts,jsx,tsx}'
  ],
  theme: {
    extend: {
      colors: {
        obsidian: {
          950: '#0B0C10',
          900: '#11131A',
          800: '#181B24',
          700: '#222634'
        }
      },
      fontFamily: {
        sans: [
          'Inter',
          '"Source Han Sans SC"',
          '"Noto Sans CJK SC"',
          '"思源黑体"',
          '"Microsoft YaHei UI"',
          '"Microsoft YaHei"',
          '-apple-system',
          'BlinkMacSystemFont',
          'sans-serif'
        ],
        mono: [
          'Inter',
          '"JetBrains Mono"',
          'ui-monospace',
          'SFMono-Regular',
          'monospace'
        ]
      }
    }
  },
  plugins: []
}
