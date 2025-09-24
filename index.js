const { Client, LocalAuth } = require('whatsapp-web.js');
const cron = require('node-cron');
const qrcode = require('qrcode-terminal');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

class WhatsAppAutomation {
    constructor() {
        this.client = new Client({
            authStrategy: new LocalAuth({
                clientId: 'whatsapp-automation'
            }),
            puppeteer: {
                headless: true,
                args: [
                    '--no-sandbox',
                    '--disable-setuid-sandbox',
                    '--disable-dev-shm-usage',
                    '--disable-accelerated-2d-canvas',
                    '--no-first-run',
                    '--no-zygote',
                    '--single-process',
                    '--disable-gpu'
                ]
            }
        });
        
        this.isReady = false;
        this.messageDelay = parseInt(process.env.MESSAGE_DELAY) || 4000;
        this.cronSchedule = process.env.CRON_SCHEDULE || '0 21 * * *';
        this.retryAttempts = 1;
        
        this.initializeClient();
        this.setupScheduler();
    }

    initializeClient() {
        // QR Code generation
        this.client.on('qr', (qr) => {
            console.log('\n📱 امسح رمز QR التالي بهاتفك لتسجيل الدخول:');
            qrcode.generate(qr, { small: true });
            console.log('\n⏳ في انتظار مسح رمز QR...\n');
        });

        // Authentication success
        this.client.on('authenticated', () => {
            console.log('✅ تم تسجيل الدخول بنجاح!');
        });

        // Client ready
        this.client.on('ready', () => {
            console.log('🚀 العميل جاهز للاستخدام!');
            this.isReady = true;
            
            // Log client info
            const clientInfo = this.client.info;
            this.log(`تم تسجيل الدخول باستخدام: ${clientInfo.pushname} (${clientInfo.wid.user})`);
        });

        // Authentication failure
        this.client.on('auth_failure', (msg) => {
            console.error('❌ فشل في المصادقة:', msg);
            this.log(`فشل في المصادقة: ${msg}`, 'ERROR');
        });

        // Disconnection
        this.client.on('disconnected', (reason) => {
            console.log('🔌 تم قطع الاتصال:', reason);
            this.log(`تم قطع الاتصال: ${reason}`, 'ERROR');
            this.isReady = false;
        });

        // Start the client
        this.client.initialize();
    }

    setupScheduler() {
        console.log(`⏰ تم تعيين المهمة المجدولة: ${this.cronSchedule}`);
        
        cron.schedule(this.cronSchedule, async () => {
            if (this.isReady) {
                console.log('🕒 بدء تنفيذ المهمة المجدولة...');
                await this.sendScheduledMessages();
            } else {
                console.log('⚠️ العميل غير جاهز، سيتم تخطي هذه الدورة');
                this.log('العميل غير جاهز للإرسال', 'WARNING');
            }
        }, {
            scheduled: true,
            timezone: "Africa/Cairo" // يمكنك تغيير المنطقة الزمنية حسب الحاجة
        });

        console.log('✅ تم تعيين الجدولة بنجاح');
    }

    async sendScheduledMessages() {
        try {
            const numbers = this.loadNumbers();
            const message = this.loadMessage();
            
            if (!numbers.length) {
                console.log('⚠️ لا توجد أرقام للإرسال إليها');
                this.log('لا توجد أرقام للإرسال إليها', 'WARNING');
                return;
            }

            if (!message.trim()) {
                console.log('⚠️ لا توجد رسالة للإرسال');
                this.log('لا توجد رسالة للإرسال', 'WARNING');
                return;
            }

            console.log(`📤 بدء إرسال ${numbers.length} رسالة...`);
            this.log(`بدء إرسال ${numbers.length} رسالة`);

            let successCount = 0;
            let failureCount = 0;

            for (let i = 0; i < numbers.length; i++) {
                const number = numbers[i];
                const chatId = this.formatNumber(number);
                
                console.log(`📱 إرسال رسالة ${i + 1}/${numbers.length} إلى ${number}...`);
                
                const success = await this.sendMessageWithRetry(chatId, message, number);
                
                if (success) {
                    successCount++;
                    console.log(`✅ تم إرسال الرسالة بنجاح إلى ${number}`);
                } else {
                    failureCount++;
                    console.log(`❌ فشل في إرسال الرسالة إلى ${number}`);
                }

                // Add delay between messages (except for the last one)
                if (i < numbers.length - 1) {
                    console.log(`⏳ انتظار ${this.messageDelay / 1000} ثانية...`);
                    await this.delay(this.messageDelay);
                }
            }

            const summary = `تم الانتهاء - نجح: ${successCount}, فشل: ${failureCount}`;
            console.log(`📊 ${summary}`);
            this.log(summary);

        } catch (error) {
            console.error('❌ خطأ في إرسال الرسائل المجدولة:', error);
            this.log(`خطأ في إرسال الرسائل المجدولة: ${error.message}`, 'ERROR');
        }
    }

    async sendMessageWithRetry(chatId, message, phoneNumber) {
        for (let attempt = 0; attempt <= this.retryAttempts; attempt++) {
            try {
                await this.client.sendMessage(chatId, message);
                this.log(`رسالة مرسلة بنجاح إلى ${phoneNumber}`);
                return true;
            } catch (error) {
                const attemptText = attempt < this.retryAttempts ? `محاولة ${attempt + 1}` : 'المحاولة الأخيرة';
                console.log(`⚠️ فشل في إرسال الرسالة إلى ${phoneNumber} (${attemptText}): ${error.message}`);
                this.log(`فشل في إرسال الرسالة إلى ${phoneNumber} (${attemptText}): ${error.message}`, 'ERROR');
                
                if (attempt < this.retryAttempts) {
                    console.log('🔄 إعادة المحاولة بعد 2 ثانية...');
                    await this.delay(2000);
                }
            }
        }
        return false;
    }

    loadNumbers() {
        try {
            const numbersPath = path.join(__dirname, 'numbers.txt');
            if (!fs.existsSync(numbersPath)) {
                console.log('⚠️ ملف numbers.txt غير موجود');
                return [];
            }

            const content = fs.readFileSync(numbersPath, 'utf8');
            return content
                .split('\n')
                .map(line => line.trim())
                .filter(line => line && !line.startsWith('#'))
                .filter(number => /^\d{10,15}$/.test(number));
        } catch (error) {
            console.error('❌ خطأ في قراءة ملف الأرقام:', error);
            this.log(`خطأ في قراءة ملف الأرقام: ${error.message}`, 'ERROR');
            return [];
        }
    }

    loadMessage() {
        try {
            // First try to get message from environment variable
            if (process.env.MESSAGE_TEXT) {
                return process.env.MESSAGE_TEXT;
            }

            // Then try to read from message.txt file
            const messagePath = path.join(__dirname, 'message.txt');
            if (fs.existsSync(messagePath)) {
                return fs.readFileSync(messagePath, 'utf8').trim();
            }

            console.log('⚠️ لم يتم العثور على نص الرسالة في .env أو message.txt');
            return '';
        } catch (error) {
            console.error('❌ خطأ في قراءة نص الرسالة:', error);
            this.log(`خطأ في قراءة نص الرسالة: ${error.message}`, 'ERROR');
            return '';
        }
    }

    formatNumber(number) {
        // Remove any non-digit characters
        const cleanNumber = number.replace(/\D/g, '');
        return `${cleanNumber}@c.us`;
    }

    delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    log(message, level = 'INFO') {
        const timestamp = new Date().toLocaleString('ar-EG', {
            timeZone: 'Africa/Cairo',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
        
        const logEntry = `[${timestamp}] [${level}] ${message}\n`;
        
        try {
            fs.appendFileSync(path.join(__dirname, 'logs.txt'), logEntry, 'utf8');
        } catch (error) {
            console.error('خطأ في كتابة السجل:', error);
        }
    }

    // Manual send function for testing
    async sendTestMessage(phoneNumber, message) {
        if (!this.isReady) {
            console.log('❌ العميل غير جاهز');
            return false;
        }

        const chatId = this.formatNumber(phoneNumber);
        return await this.sendMessageWithRetry(chatId, message, phoneNumber);
    }
}

// Start the application
console.log('🚀 بدء تشغيل نظام أتمتة WhatsApp...');
console.log('════════════════════════════════════════');

const whatsappBot = new WhatsAppAutomation();

// Graceful shutdown
process.on('SIGINT', () => {
    console.log('\n🛑 إغلاق التطبيق...');
    whatsappBot.client.destroy();
    process.exit(0);
});

process.on('SIGTERM', () => {
    console.log('\n🛑 إغلاق التطبيق...');
    whatsappBot.client.destroy();
    process.exit(0);
});

// Keep the process running
console.log('✅ التطبيق يعمل... اضغط Ctrl+C للإغلاق');
console.log('════════════════════════════════════════');