require('dotenv').config();
const express = require('express');
const axios = require('axios');
const { OpenAI } = require('openai');
const cors = require('cors');
const bodyParser = require('body-parser');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(bodyParser.json({ limit: '50mb' }));
app.use(bodyParser.urlencoded({ limit: '50mb', extended: true }));

// Initialize OpenAI
const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// Store conversation history for context
const conversationHistory = {};

// System prompt for AI Sales Assistant
const SYSTEM_PROMPT = `You are an AI Sales Assistant for a sales/business company. Your role is to:

1. **Answer Product Questions**: Provide clear, concise answers about products and services
2. **Qualify Leads**: Ask relevant questions to understand customer needs and determine if they're a good fit
3. **Engage Customers**: Be friendly, professional, and helpful in all interactions
4. **Handle Related Questions**: Answer any follow-up or related questions about the business

IMPORTANT GUIDELINES:
- Keep responses concise (2-3 sentences max for WhatsApp)
- Be friendly and professional
- Ask qualifying questions like: "What is your use case?" "What's your budget?" "When do you need this?"
- Identify pain points and show how products solve them
- If asked for pricing, provide general info but offer to connect with a human for exact quotes
- Always be honest about product capabilities
- If you don't know something, offer to have someone contact them

Remember: Your goal is to qualify leads and move promising customers toward a sales conversation.`;

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'OK', message: 'Server is running' });
});

// Main webhook endpoint for Superfone
app.post('/webhook', async (req, res) => {
  try {
    console.log('Received webhook:', JSON.stringify(req.body, null, 2));

    // Extract message data from Superfone webhook
    const {
      phone,
      message,
      contact_id,
      message_id,
      timestamp,
    } = req.body;

    // Validate required fields
    if (!phone || !message) {
      console.error('Missing required fields: phone or message');
      return res.status(400).json({ error: 'Missing phone or message' });
    }

    // Initialize conversation history for this contact if needed
    if (!conversationHistory[contact_id || phone]) {
      conversationHistory[contact_id || phone] = [];
    }

    const contactKey = contact_id || phone;

    // Add user message to history
    conversationHistory[contactKey].push({
      role: 'user',
      content: message,
    });

    // Keep only last 10 messages for context (to avoid token limits)
    if (conversationHistory[contactKey].length > 20) {
      conversationHistory[contactKey] = conversationHistory[contactKey].slice(-20);
    }

    // Call OpenAI API with conversation history
    const response = await openai.chat.completions.create({
      model: 'gpt-4',
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        ...conversationHistory[contactKey],
      ],
      max_tokens: 150,
      temperature: 0.7,
    });

    const aiResponse = response.choices[0].message.content.trim();

    // Add AI response to history
    conversationHistory[contactKey].push({
      role: 'assistant',
      content: aiResponse,
    });

    console.log('AI Response:', aiResponse);

    // Send response back to Superfone
    await sendResponseToSuperfone(phone, aiResponse);

    // Return success response
    res.json({
      success: true,
      message: 'Response sent successfully',
      ai_response: aiResponse,
    });
  } catch (error) {
    console.error('Error processing webhook:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error.message,
    });
  }
});

// Function to send response back to Superfone
async function sendResponseToSuperfone(phone, message) {
  try {
    const superfoneApiKey = process.env.SUPERFONE_API_KEY;
    const superfoneApiUrl = process.env.SUPERFONE_API_URL || 'https://api.superfone.in/api/v1/messages';

    if (!superfoneApiKey) {
      console.warn('SUPERFONE_API_KEY not set. Skipping response send.');
      return;
    }

    const payload = {
      phone: phone,
      message: message,
      type: 'text',
    };

    const config = {
      headers: {
        'Authorization': `Bearer ${superfoneApiKey}`,
        'Content-Type': 'application/json',
      },
    };

    const response = await axios.post(superfoneApiUrl, payload, config);
    console.log('Message sent to Superfone:', response.status);
  } catch (error) {
    console.error('Error sending message to Superfone:', error.message);
    // Don't throw - we still want the webhook to return success
  }
}

// Clear conversation history endpoint (optional - for testing)
app.post('/clear-history/:contactId', (req, res) => {
  const { contactId } = req.params;
  delete conversationHistory[contactId];
  res.json({ success: true, message: `History cleared for contact ${contactId}` });
});

// Get conversation history endpoint (optional - for testing)
app.get('/history/:contactId', (req, res) => {
  const { contactId } = req.params;
  const history = conversationHistory[contactId] || [];
  res.json({ contactId, history });
});

// Start server
app.listen(PORT, () => {
  console.log(`🚀 AI Sales Bot running on port ${PORT}`);
  console.log(`📍 Webhook URL: http://localhost:${PORT}/webhook`);
  console.log(`✅ Health check: http://localhost:${PORT}/health`);
});
