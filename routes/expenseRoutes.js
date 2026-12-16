const express = require('express');
const multer = require('multer');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const Expense = require('../models/Expense');
const User = require('../models/User');
const auth = require('../middleware/authMiddleware');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const MODEL_NAME = 'gemini-3.5-flash-lite';

router.post('/scan', auth, upload.single('receiptImage'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'Please select a receipt image.' });

    const model = genAI.getGenerativeModel({ model: MODEL_NAME });
    const prompt = `
      Analyze this CV-preprocessed receipt image. Extract details and return ONLY raw JSON:
      {
        "merchantName": "string",
        "amount": number,
        "taxAmount": number,
        "category": "Utilities" | "Groceries" | "Transport" | "Dining" | "Medical" | "Shopping",
        "expenseDate": "YYYY-MM-DD"
      }
    `;

    const imagePart = {
      inlineData: { data: req.file.buffer.toString('base64'), mimeType: req.file.mimetype }
    };

    const result = await model.generateContent([prompt, imagePart]);
    const extracted = JSON.parse(result.response.text().replace(/```json|```/g, '').trim());

    const user = await User.findById(req.user.id);
    const anomalyFlag = extracted.amount > (user.monthlyBudgetLimit * 0.25) ? 'High-Spend Alert' : 'Normal';

    const savedExpense = await Expense.create({
      ...extracted,
      aiAnomalyFlag: anomalyFlag,
      userId: req.user.id
    });

    res.status(201).json({ message: 'CV + AI extracted & saved receipt!', expense: savedExpense });
  } catch (err) {
    res.status(500).json({ message: 'Scan failed: ' + err.message });
  }
});

router.post('/ai-text-entry', auth, async (req, res) => {
  try {
    const { sentence } = req.body;
    if (!sentence) return res.status(400).json({ message: 'Enter an expense sentence.' });

    const today = new Date().toISOString().split('T')[0];
    const model = genAI.getGenerativeModel({ model: MODEL_NAME });
    const prompt = `
      Today is ${today}. Perform Named Entity Recognition (NER) and extract expense fields from:
      "${sentence}"
      Return ONLY raw JSON:
      {
        "merchantName": "string",
        "amount": number,
        "taxAmount": number,
        "category": "Utilities" | "Groceries" | "Transport" | "Dining" | "Medical" | "Shopping",
        "expenseDate": "YYYY-MM-DD",
        "entities": [
          {"text": "extracted token", "label": "PERSON" | "ORG" | "GPE" | "MONEY" | "DATE"}
        ]
      }
    `;

    const result = await model.generateContent(prompt);
    const parsed = JSON.parse(result.response.text().replace(/```json|```/g, '').trim());

    const user = await User.findById(req.user.id);
    const anomalyFlag = parsed.amount > (user.monthlyBudgetLimit * 0.25) ? 'High-Spend Alert' : 'Normal';

    const savedExpense = await Expense.create({
      merchantName: parsed.merchantName,
      amount: parsed.amount,
      taxAmount: parsed.taxAmount || 0,
      category: parsed.category,
      expenseDate: parsed.expenseDate,
      aiAnomalyFlag: anomalyFlag,
      userId: req.user.id
    });

    res.status(201).json({
      message: 'NLP Entities extracted & saved!',
      expense: savedExpense,
      entities: parsed.entities || []
    });
  } catch (err) {
    res.status(500).json({ message: 'NLP Error: ' + err.message });
  }
});

router.get('/', auth, async (req, res) => {
  try {
    const expenses = await Expense.find({ userId: req.user.id }).sort({ createdAt: -1 });
    const user = await User.findById(req.user.id);

    const totalSpend = expenses.reduce((sum, item) => sum + item.amount, 0);
    const totalTax = expenses.reduce((sum, item) => sum + item.taxAmount, 0);
    const alertCount = expenses.filter(item => item.aiAnomalyFlag === 'High-Spend Alert').length;

    const merchantCounts = {};
    expenses.forEach((exp) => {
      const m = exp.merchantName.toUpperCase();
      merchantCounts[m] = (merchantCounts[m] || 0) + 1;
    });

    const repeatedMerchants = Object.entries(merchantCounts)
      .filter(([, count]) => count > 1)
      .map(([merchant, count]) => ({ merchant, count }));

    res.json({
      expenses,
      knowledgeGraph: {
        userNode: user.fullName,
        totalNodes: 1 + expenses.length + Object.keys(merchantCounts).length,
        repeatedMerchants
      },
      stats: {
        totalSpend,
        remainingBudget: user.monthlyBudgetLimit - totalSpend,
        totalTax,
        alertCount
      }
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/ai-chat', auth, async (req, res) => {
  try {
    const { question } = req.body;
    const expenses = await Expense.find({ userId: req.user.id }).sort({ createdAt: -1 });
    const user = await User.findById(req.user.id);

    const model = genAI.getGenerativeModel({ model: MODEL_NAME });
    const prompt = `
      You are BillSnap AI Copilot for ${user.fullName} (Budget: PKR ${user.monthlyBudgetLimit}).
      Database Records: ${JSON.stringify(expenses)}
      Question: "${question}"
      Reply in 2 concise sentences using PKR currency based on the database records.
    `;
    const result = await model.generateContent(prompt);
    res.json({ reply: result.response.text().trim() });
  } catch (err) {
    res.status(500).json({ message: 'AI Copilot error: ' + err.message });
  }
});

router.put('/:id', auth, async (req, res) => {
  const updated = await Expense.findOneAndUpdate({ _id: req.params.id, userId: req.user.id }, req.body, { new: true });
  res.json(updated);
});

router.delete('/:id', auth, async (req, res) => {
  await Expense.findOneAndDelete({ _id: req.params.id, userId: req.user.id });
  res.json({ message: 'Deleted' });
});

module.exports = router;
