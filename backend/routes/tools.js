const express = require('express');
const { authMiddleware, requireAuth } = require('../middleware/authMiddleware');
const { decode } = require('../services/pasteDecode');

const router = express.Router();

// "Decode" in the Add IPTV Source window: peel base64 / URL / hex layers off a
// pasted string and decrypt any paste.sh link in it (services/pasteDecode.js).
router.post('/decode', authMiddleware, requireAuth, async (req, res) => {
  const text = req.body && req.body.text;
  if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'nothing to decode' });
  if (text.length > 200000) return res.status(413).json({ error: 'that is too long to decode here' });
  res.json(await decode(text));
});

module.exports = router;
