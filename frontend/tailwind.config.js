/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Outfit", "ui-sans-serif", "system-ui", "sans-serif"],
        serif: ["Fraunces", "Georgia", "serif"],
      },
      colors: {
        ink: "#101614",
        pine: "#17352c",
        moss: "#9ddec0",
        gold: "#e0c27a",
        clay: "#e07a66",
        cream: "#f7f1e6",
        desk: "#e6dfd1",
      },
      boxShadow: {
        phone: "0 30px 70px rgba(48, 36, 18, 0.28), inset 0 0 0 1px rgba(255,255,255,0.06)",
      },
    },
  },
  plugins: [],
};
