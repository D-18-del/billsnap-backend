const mongoose = require('mongoose');

const expenseSchema = new mongoose.Schema({
  merchantName: { type: String, required: true },
  amount: { type: Number, required: true },
  taxAmount: { type: Number, default: 0 },
  category: { type: String, default: 'General' },
  expenseDate: { type: String, required: true },
  aiAnomalyFlag: { type: String, default: 'Normal' },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

module.exports = mongoose.model('Expense', expenseSchema);

