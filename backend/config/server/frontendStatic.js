// Serves the built frontend (with React-router fallback) or a how-to-build page.
// Mounted last, after every API route.
const express = require('express');
const path = require('path');
const fs = require('fs');
const logger = require('../logger');
const BACKEND_DIR = path.join(__dirname, '..', '..');

module.exports = function serveFrontend(app) {
// Serve static frontend files if build directory exists
const frontendBuildPath = path.join(BACKEND_DIR, '../frontend/build');
if (fs.existsSync(frontendBuildPath)) {
    logger.info(`Serving frontend from ${frontendBuildPath}`);
    app.use(express.static(frontendBuildPath));
    
    // Handle React routing
    app.get('*', (req, res) => {
        if (!req.path.startsWith('/api/')) {
            res.sendFile(path.join(frontendBuildPath, 'index.html'));
        } else {
            res.status(404).json({ error: 'API endpoint not found' });
        }
    });
} else {
    logger.warn(`Frontend build directory not found at ${frontendBuildPath}`);
    
    // Serve a message explaining how to build the frontend
    app.get('/', (req, res) => {
        res.status(200).send(`
            <html>
                <head>
                    <title>IPTV Guru Backend</title>
                    <style>
                        body {
                            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Oxygen, Ubuntu, Cantarell, "Open Sans", "Helvetica Neue", sans-serif;
                            line-height: 1.6;
                            color: #333;
                            max-width: 800px;
                            margin: 40px auto;
                            padding: 20px;
                        }
                        pre {
                            background-color: #f5f5f5;
                            padding: 15px;
                            border-radius: 5px;
                            overflow-x: auto;
                        }
                        h1 {
                            border-bottom: 1px solid #ddd;
                            padding-bottom: 10px;
                        }
                        .success {
                            color: #2ecc71;
                        }
                    </style>
                </head>
                <body>
                    <h1>IPTV Guru Backend is running! <span class="success">✓</span></h1>
                    <p>The backend server is running correctly, but the frontend build was not found.</p>
                    <p>To build the frontend, run the following commands:</p>
                    <pre>
cd ../frontend
npm install
npm run build
                    </pre>
                    <p>This will create the necessary build files that the backend can serve.</p>
                    <p>For development, you can alternatively run the frontend server separately:</p>
                    <pre>
cd ../frontend
npm install
npm start
                    </pre>
                    <p>API endpoints are available at <a href="/api">/api</a></p>
                </body>
            </html>
        `);
    });
}
};
