/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        do: {
          blue: '#0080FF',
          dark: '#031B4E',
          navy: '#0A2540',
          slate: '#1B2B41',
          mist: '#E8F1F8',
          foam: '#F4F8FB',
          coral: '#C45C26',
          teal: '#0D9488',
        },
      },
      fontFamily: {
        display: ['"Segoe UI"', 'system-ui', 'sans-serif'],
        body: ['"Segoe UI"', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
