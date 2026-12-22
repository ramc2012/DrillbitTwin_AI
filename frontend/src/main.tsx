import React from 'react'
import ReactDOM from 'react-dom/client'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import CssBaseline from '@mui/material/CssBaseline'
import App from './App'
import './index.css'
import './api'

// Disable browser right-click context menu (prevents white popup on HMI touch screen / hard clicks)
document.addEventListener('contextmenu', (event) => {
    event.preventDefault();
});

const ahwrTheme = createTheme({
    palette: {
        mode: 'dark',
        primary: { main: '#38bdf8' },
        secondary: { main: '#a78bfa' },
        background: { default: '#0f172a', paper: '#1e293b' },
        divider: '#334155',
        text: { primary: '#f8fafc', secondary: '#94a3b8' },
    },
    typography: {
        fontFamily: 'Inter, sans-serif',
    },
    components: {
        MuiCssBaseline: {
            styleOverrides: {
                body: {
                    backgroundColor: '#0f172a',
                    color: '#f8fafc',
                },
            },
        },
    },
});

ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
        <ThemeProvider theme={ahwrTheme}>
            <CssBaseline />
            <App />
        </ThemeProvider>
    </React.StrictMode>,
)
