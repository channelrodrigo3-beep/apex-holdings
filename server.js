const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcrypt');
const session = require('express-session');
const path = require('path');

const app = express();
const PORT = 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));
app.use(session({
    secret: 'apex-secret',
    resave: false,
    saveUninitialized: false
}));

const db = new sqlite3.Database('./apex.db');

db.serialize(() => {
    // Users table
    db.run(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE,
        email TEXT UNIQUE,
        password TEXT,
        cash REAL DEFAULT 100000,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    
    // Portfolio table
    db.run(`CREATE TABLE IF NOT EXISTS portfolio (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        symbol TEXT,
        shares INTEGER,
        avg_price REAL
    )`);
    
    // Transactions table
    db.run(`CREATE TABLE IF NOT EXISTS transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        symbol TEXT,
        type TEXT,
        shares INTEGER,
        price REAL,
        total REAL,
        date DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    
    // Stocks table with more data
    db.run(`CREATE TABLE IF NOT EXISTS stocks (
        symbol TEXT PRIMARY KEY,
        name TEXT,
        price REAL,
        change REAL,
        volume INTEGER,
        market_cap TEXT,
        day_high REAL,
        day_low REAL,
        last_updated DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    
    // Insert default stocks with full data
    const stocksData = [
        { symbol: 'AAPL', name: 'Apple Inc.', price: 175.32, volume: 52400000, market_cap: '2.8T', day_high: 178.12, day_low: 174.45 },
        { symbol: 'GOOGL', name: 'Alphabet Inc.', price: 142.65, volume: 18700000, market_cap: '1.8T', day_high: 144.23, day_low: 141.87 },
        { symbol: 'MSFT', name: 'Microsoft Corp.', price: 378.45, volume: 19800000, market_cap: '2.9T', day_high: 382.34, day_low: 376.89 },
        { symbol: 'AMZN', name: 'Amazon.com Inc.', price: 145.78, volume: 32100000, market_cap: '1.5T', day_high: 147.56, day_low: 144.23 },
        { symbol: 'TSLA', name: 'Tesla Inc.', price: 245.67, volume: 98700000, market_cap: '780B', day_high: 252.34, day_low: 242.56 },
        { symbol: 'META', name: 'Meta Platforms', price: 334.56, volume: 14500000, market_cap: '860B', day_high: 338.12, day_low: 332.45 },
        { symbol: 'NVDA', name: 'NVIDIA Corp.', price: 895.23, volume: 43200000, market_cap: '2.2T', day_high: 912.34, day_low: 887.65 },
        { symbol: 'JPM', name: 'JPMorgan Chase', price: 185.45, volume: 8900000, market_cap: '540B', day_high: 187.23, day_low: 184.12 },
        { symbol: 'V', name: 'Visa Inc.', price: 268.34, volume: 6500000, market_cap: '540B', day_high: 270.12, day_low: 266.45 },
        { symbol: 'WMT', name: 'Walmart Inc.', price: 165.78, volume: 5200000, market_cap: '445B', day_high: 167.23, day_low: 164.56 }
    ];
    
    stocksData.forEach(s => {
        db.run(`INSERT OR IGNORE INTO stocks (symbol, name, price, volume, market_cap, day_high, day_low) 
                VALUES (?, ?, ?, ?, ?, ?, ?)`, 
                [s.symbol, s.name, s.price, s.volume, s.market_cap, s.day_high, s.day_low]);
    });
});

// ============ USER ROUTES ============
app.post('/api/register', async (req, res) => {
    const { username, email, password } = req.body;
    const hashed = await bcrypt.hash(password, 10);
    db.run("INSERT INTO users (username, email, password) VALUES (?, ?, ?)", [username, email, hashed], function(err) {
        if (err) return res.status(400).json({ error: err.message });
        res.json({ success: true });
    });
});

app.post('/api/login', (req, res) => {
    const { username, password } = req.body;
    db.get("SELECT * FROM users WHERE username = ?", [username], async (err, user) => {
        if (err || !user) return res.status(401).json({ error: "Invalid" });
        const valid = await bcrypt.compare(password, user.password);
        if (!valid) return res.status(401).json({ error: "Invalid" });
        req.session.userId = user.id;
        req.session.user = user;
        res.json({ success: true, user });
    });
});

app.post('/api/logout', (req, res) => {
    req.session.destroy();
    res.json({ success: true });
});

app.get('/api/user', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Unauthorized" });
    db.get("SELECT * FROM users WHERE id = ?", [req.session.userId], (err, user) => {
        if (err) return res.status(500).json({ error: err });
        db.all("SELECT * FROM portfolio WHERE user_id = ?", [user.id], (err, portfolio) => {
            db.all("SELECT * FROM stocks", (err, stocks) => {
                let portfolioValue = 0;
                portfolio.forEach(p => {
                    const stock = stocks.find(s => s.symbol === p.symbol);
                    if (stock) portfolioValue += stock.price * p.shares;
                });
                res.json({ ...user, portfolioValue, totalValue: user.cash + portfolioValue });
            });
        });
    });
});

app.get('/api/stocks', (req, res) => {
    db.all("SELECT * FROM stocks", (err, rows) => {
        res.json(rows);
    });
});

app.get('/api/portfolio', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Unauthorized" });
    db.all("SELECT * FROM portfolio WHERE user_id = ?", [req.session.userId], (err, portfolio) => {
        db.all("SELECT * FROM stocks", (err, stocks) => {
            const enriched = portfolio.map(p => {
                const stock = stocks.find(s => s.symbol === p.symbol);
                return { 
                    ...p, 
                    currentPrice: stock?.price || 0, 
                    totalValue: (stock?.price || 0) * p.shares,
                    gainLoss: ((stock?.price || 0) - p.avg_price) * p.shares,
                    gainPercent: ((stock?.price || 0) - p.avg_price) / p.avg_price * 100
                };
            });
            res.json(enriched);
        });
    });
});

app.get('/api/transactions', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Unauthorized" });
    db.all("SELECT * FROM transactions WHERE user_id = ? ORDER BY date DESC LIMIT 50", [req.session.userId], (err, rows) => {
        res.json(rows);
    });
});

app.post('/api/buy', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Unauthorized" });
    const { symbol, shares } = req.body;
    db.get("SELECT * FROM stocks WHERE symbol = ?", [symbol], (err, stock) => {
        if (!stock) return res.status(400).json({ error: "Stock not found" });
        const cost = stock.price * shares;
        db.get("SELECT * FROM users WHERE id = ?", [req.session.userId], (err, user) => {
            if (user.cash < cost) return res.status(400).json({ error: "Insufficient funds" });
            db.run("UPDATE users SET cash = cash - ? WHERE id = ?", [cost, req.session.userId]);
            db.get("SELECT * FROM portfolio WHERE user_id = ? AND symbol = ?", [req.session.userId, symbol], (err, holding) => {
                if (holding) {
                    const newShares = holding.shares + shares;
                    const newAvg = ((holding.avg_price * holding.shares) + (stock.price * shares)) / newShares;
                    db.run("UPDATE portfolio SET shares = ?, avg_price = ? WHERE user_id = ? AND symbol = ?", 
                        [newShares, newAvg, req.session.userId, symbol]);
                } else {
                    db.run("INSERT INTO portfolio (user_id, symbol, shares, avg_price) VALUES (?, ?, ?, ?)", 
                        [req.session.userId, symbol, shares, stock.price]);
                }
                db.run("INSERT INTO transactions (user_id, symbol, type, shares, price, total) VALUES (?, ?, ?, ?, ?, ?)",
                    [req.session.userId, symbol, 'BUY', shares, stock.price, cost]);
                res.json({ success: true, message: `Bought ${shares} shares of ${symbol} at $${stock.price}` });
            });
        });
    });
});

app.post('/api/sell', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Unauthorized" });
    const { symbol, shares } = req.body;
    db.get("SELECT * FROM stocks WHERE symbol = ?", [symbol], (err, stock) => {
        const value = stock.price * shares;
        db.get("SELECT * FROM portfolio WHERE user_id = ? AND symbol = ?", [req.session.userId, symbol], (err, holding) => {
            if (!holding || holding.shares < shares) return res.status(400).json({ error: "Not enough shares" });
            db.run("UPDATE users SET cash = cash + ? WHERE id = ?", [value, req.session.userId]);
            if (holding.shares === shares) {
                db.run("DELETE FROM portfolio WHERE user_id = ? AND symbol = ?", [req.session.userId, symbol]);
            } else {
                db.run("UPDATE portfolio SET shares = shares - ? WHERE user_id = ? AND symbol = ?", [shares, req.session.userId, symbol]);
            }
            db.run("INSERT INTO transactions (user_id, symbol, type, shares, price, total) VALUES (?, ?, ?, ?, ?, ?)",
                [req.session.userId, symbol, 'SELL', shares, stock.price, value]);
            res.json({ success: true, message: `Sold ${shares} shares of ${symbol} at $${stock.price}` });
        });
    });
});

app.put('/api/user/profile', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Unauthorized" });
    const { username, email } = req.body;
    if (username) {
        db.run("UPDATE users SET username = ? WHERE id = ?", [username, req.session.userId]);
    }
    if (email) {
        db.run("UPDATE users SET email = ? WHERE id = ?", [email, req.session.userId]);
    }
    res.json({ success: true });
});

// ============ FULL ADMIN CONTROL ============
const ADMIN_SECRET = 'ApexMaster2024';

// Get all users with full details
app.get('/api/admin/:secret/users', (req, res) => {
    if (req.params.secret !== ADMIN_SECRET) return res.status(403).json({ error: "Unauthorized" });
    db.all(`SELECT u.*, 
            (SELECT SUM(shares * s.price) FROM portfolio p JOIN stocks s ON p.symbol = s.symbol WHERE p.user_id = u.id) as portfolio_value 
            FROM users u`, (err, users) => {
        res.json(users);
    });
});

// Get single user details
app.get('/api/admin/:secret/user/:id', (req, res) => {
    if (req.params.secret !== ADMIN_SECRET) return res.status(403).json({ error: "Unauthorized" });
    db.get("SELECT * FROM users WHERE id = ?", [req.params.id], (err, user) => {
        db.all("SELECT * FROM portfolio WHERE user_id = ?", [req.params.id], (err, portfolio) => {
            db.all("SELECT * FROM transactions WHERE user_id = ? ORDER BY date DESC LIMIT 100", [req.params.id], (err, transactions) => {
                res.json({ user, portfolio, transactions });
            });
        });
    });
});

// Update user cash
app.post('/api/admin/:secret/user/:id/cash', (req, res) => {
    if (req.params.secret !== ADMIN_SECRET) return res.status(403).json({ error: "Unauthorized" });
    const { amount } = req.body;
    db.run("UPDATE users SET cash = cash + ? WHERE id = ?", [amount, req.params.id], function(err) {
        res.json({ success: true, newCash: amount });
    });
});

// Set exact user cash
app.post('/api/admin/:secret/user/:id/setcash', (req, res) => {
    if (req.params.secret !== ADMIN_SECRET) return res.status(403).json({ error: "Unauthorized" });
    const { cash } = req.body;
    db.run("UPDATE users SET cash = ? WHERE id = ?", [cash, req.params.id], function(err) {
        res.json({ success: true });
    });
});

// Reset user account
app.post('/api/admin/:secret/user/:id/reset', (req, res) => {
    if (req.params.secret !== ADMIN_SECRET) return res.status(403).json({ error: "Unauthorized" });
    db.run("DELETE FROM portfolio WHERE user_id = ?", [req.params.id]);
    db.run("DELETE FROM transactions WHERE user_id = ?", [req.params.id]);
    db.run("UPDATE users SET cash = 100000 WHERE id = ?", [req.params.id]);
    res.json({ success: true });
});

// Delete user
app.delete('/api/admin/:secret/user/:id', (req, res) => {
    if (req.params.secret !== ADMIN_SECRET) return res.status(403).json({ error: "Unauthorized" });
    db.run("DELETE FROM portfolio WHERE user_id = ?", [req.params.id]);
    db.run("DELETE FROM transactions WHERE user_id = ?", [req.params.id]);
    db.run("DELETE FROM users WHERE id = ?", [req.params.id]);
    res.json({ success: true });
});

// Get all stocks
app.get('/api/admin/:secret/stocks', (req, res) => {
    if (req.params.secret !== ADMIN_SECRET) return res.status(403).json({ error: "Unauthorized" });
    db.all("SELECT * FROM stocks", (err, stocks) => {
        res.json(stocks);
    });
});

// Update stock price with automatic change calculation
app.post('/api/admin/:secret/stock/:symbol/price', (req, res) => {
    if (req.params.secret !== ADMIN_SECRET) return res.status(403).json({ error: "Unauthorized" });
    const { price } = req.body;
    db.get("SELECT price FROM stocks WHERE symbol = ?", [req.params.symbol], (err, stock) => {
        const oldPrice = stock.price;
        const change = ((price - oldPrice) / oldPrice) * 100;
        db.run("UPDATE stocks SET price = ?, change = ?, last_updated = CURRENT_TIMESTAMP WHERE symbol = ?", 
            [price, change.toFixed(2), req.params.symbol]);
        res.json({ success: true, oldPrice, newPrice: price, change: change.toFixed(2) });
    });
});

// Update full stock details
app.put('/api/admin/:secret/stock/:symbol', (req, res) => {
    if (req.params.secret !== ADMIN_SECRET) return res.status(403).json({ error: "Unauthorized" });
    const { name, price, volume, market_cap, day_high, day_low } = req.body;
    db.run(`UPDATE stocks SET name = ?, price = ?, volume = ?, market_cap = ?, day_high = ?, day_low = ? WHERE symbol = ?`,
        [name, price, volume, market_cap, day_high, day_low, req.params.symbol]);
    res.json({ success: true });
});

// Add new stock
app.post('/api/admin/:secret/stock', (req, res) => {
    if (req.params.secret !== ADMIN_SECRET) return res.status(403).json({ error: "Unauthorized" });
    const { symbol, name, price, volume, market_cap } = req.body;
    db.run(`INSERT INTO stocks (symbol, name, price, volume, market_cap, day_high, day_low) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [symbol, name, price, volume, market_cap, price, price]);
    res.json({ success: true });
});

// Delete stock
app.delete('/api/admin/:secret/stock/:symbol', (req, res) => {
    if (req.params.secret !== ADMIN_SECRET) return res.status(403).json({ error: "Unauthorized" });
    db.run("DELETE FROM stocks WHERE symbol = ?", [req.params.symbol]);
    res.json({ success: true });
});

// Get all transactions for admin
app.get('/api/admin/:secret/transactions', (req, res) => {
    if (req.params.secret !== ADMIN_SECRET) return res.status(403).json({ error: "Unauthorized" });
    db.all(`SELECT t.*, u.username FROM transactions t JOIN users u ON t.user_id = u.id ORDER BY date DESC LIMIT 200`, (err, rows) => {
        res.json(rows);
    });
});

// Get system stats
app.get('/api/admin/:secret/stats', (req, res) => {
    if (req.params.secret !== ADMIN_SECRET) return res.status(403).json({ error: "Unauthorized" });
    db.get("SELECT COUNT(*) as totalUsers, SUM(cash) as totalCash FROM users", (err, userStats) => {
        db.get("SELECT COUNT(*) as totalTrades FROM transactions", (err, tradeStats) => {
            db.get("SELECT SUM(shares * s.price) as totalPortfolio FROM portfolio p JOIN stocks s ON p.symbol = s.symbol", (err, portfolioStats) => {
                res.json({
                    totalUsers: userStats.totalUsers,
                    totalCash: userStats.totalCash,
                    totalTrades: tradeStats.totalTrades,
                    totalPortfolioValue: portfolioStats.totalPortfolio || 0
                });
            });
        });
    });
});
app.put('/api/user/password', async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Unauthorized" });
    const { currentPassword, newPassword } = req.body;
    
    db.get("SELECT password FROM users WHERE id = ?", [req.session.userId], async (err, user) => {
        if (err) return res.status(500).json({ error: "Database error" });
        
        const valid = await bcrypt.compare(currentPassword, user.password);
        if (!valid) return res.status(401).json({ error: "Current password incorrect" });
        
        const hashed = await bcrypt.hash(newPassword, 10);
        db.run("UPDATE users SET password = ? WHERE id = ?", [hashed, req.session.userId]);
        res.json({ success: true });
    });
});
// Add money to user account
app.post('/api/user/add-money', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Unauthorized" });
    const { amount } = req.body;
    
    db.run("UPDATE users SET cash = cash + ? WHERE id = ?", [amount, req.session.userId], function(err) {
        if (err) return res.status(500).json({ error: "Database error" });
        res.json({ success: true });
    });
});

// Withdraw money from user account
app.post('/api/user/withdraw-money', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Unauthorized" });
    const { amount } = req.body;
    
    db.get("SELECT cash FROM users WHERE id = ?", [req.session.userId], (err, user) => {
        if (err) return res.status(500).json({ error: "Database error" });
        
        if (user.cash < amount) {
            return res.status(400).json({ error: "Insufficient funds" });
        }
        
        db.run("UPDATE users SET cash = cash - ? WHERE id = ?", [amount, req.session.userId], function(err) {
            if (err) return res.status(500).json({ error: "Database error" });
            res.json({ success: true });
        });
    });
});
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
    console.log(`✅ Server running at http://localhost:${PORT}`);
    console.log(`🔒 FULL ADMIN PANEL: http://localhost:${PORT}/admin.html`);
    console.log(`🔑 Admin Secret: ApexMaster2024`);
});