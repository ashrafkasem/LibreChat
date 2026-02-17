
const express = require('express');
const router = express.Router();
const { User, Balance, Transaction } = require('~/db/models');
const { logger } = require('@librechat/data-schemas');

/**
 * Middleware to check for the Shared API Key.
 * This secures the endpoint so only the Laravel backend can call it.
 */
const checkApiKey = (req, res, next) => {
  const apiKey = req.headers['x-api-key'] || req.query.api_key;
  const validKey = process.env.LIBRECHAT_API_KEY;

  if (!validKey) {
    logger.error('LIBRECHAT_API_KEY is not set in environment variables.');
    return res.status(500).json({ error: 'Server configuration error' });
  }

  if (apiKey !== validKey) {
    logger.warn(`Invalid API Key attempt from ${req.ip}`);
    return res.status(403).json({ error: 'Invalid API Key' });
  }

  next();
};

/**
 * POST /api/balance-admin/set
 * Manually set a user's balance and record a transaction.
 * Body: { email, tokenCredits, context }
 */
router.post('/set', checkApiKey, async (req, res) => {
  const { email, tokenCredits, context } = req.body;

  if (!email || tokenCredits === undefined) {
    return res.status(400).json({ error: 'Email and tokenCredits are required' });
  }

  try {
    const user = await User.findOne({ email: email.toLowerCase().trim() });
    if (!user) {
      return res.status(404).json({ error: `User not found with email: ${email}` });
    }

    // 1. Get current balance
    const currentBalanceDoc = await Balance.findOne({ user: user._id });
    const currentCredits = currentBalanceDoc ? currentBalanceDoc.tokenCredits : 0;
    const newCredits = parseInt(tokenCredits, 10);

    // 2. Calculate delta for transaction record
    const delta = newCredits - currentCredits;

    // 3. Create a transaction record (tokenType must be 'credits' per schema enum)
    const transaction = new Transaction({
      user: user._id,
      tokenType: 'credits',
      context: context || 'manual_set',
      rawAmount: delta,
      tokenValue: delta,
    });

    await transaction.save();

    // 4. Update the balance directly to the target value
    const balance = await Balance.findOneAndUpdate(
      { user: user._id },
      { $set: { tokenCredits: newCredits } },
      { upsert: true, new: true }
    );

    logger.info(`Balance manually set for ${email}: ${currentCredits} -> ${newCredits} (Delta: ${delta})`);

    res.json({
      success: true,
      email: user.email,
      balance: balance.tokenCredits,
      transactionId: transaction._id,
      previousBalance: currentCredits,
    });

  } catch (error) {
    logger.error('Error setting balance:', error);
    res.status(500).json({ error: 'Internal server error', message: error.message });
  }
});

/**
 * GET /api/balance-admin/:email
 * Get a user's current balance.
 */
router.get('/:email', checkApiKey, async (req, res) => {
  try {
    const email = req.params.email.toLowerCase().trim();
    const user = await User.findOne({ email });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const balance = await Balance.findOne({ user: user._id });
    const credits = balance ? balance.tokenCredits : 0;

    res.json({
      email: user.email,
      tokenCredits: credits,
    });
  } catch (error) {
    logger.error('Error getting balance:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
