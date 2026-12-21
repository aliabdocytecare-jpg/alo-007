import 'package:flutter/material.dart';
import '../services/api_client.dart';

class LoginScreen extends StatefulWidget {
  final String lang;
  final Future<void> Function() onAuthenticated;
  const LoginScreen({super.key, required this.lang, required this.onAuthenticated});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _phoneCtrl = TextEditingController();
  final _passCtrl = TextEditingController();
  final _otpCtrl = TextEditingController();
  final _nameCtrl = TextEditingController();
  final _dobCtrl = TextEditingController();
  final _nationalityCtrl = TextEditingController();
  final _emailCtrl = TextEditingController();
  final _newPassCtrl = TextEditingController();
  final _confirmPassCtrl = TextEditingController();

  String _mode = 'phone'; // phone | password | otp | register | set_password
  String _gender = '';
  bool _exists = false;
  bool _isReset = false;
  String _patientName = '';
  String _err = '';
  bool _busy = false;

  bool get isAr => widget.lang == 'ar';
  String _errText(Object e) => e is ApiException ? e.localized(widget.lang) : e.toString();

  Future<void> _checkPhone() async {
    final phone = _phoneCtrl.text.trim();
    if (phone.isEmpty) return;
    setState(() { _busy = true; _err = ''; _isReset = false; });
    try {
      final data = await ApiClient.post('/auth/check-phone', {'phone': phone});
      if (data['phone'] != null) _phoneCtrl.text = data['phone'];
      _exists = data['exists'] == true;
      _patientName = (data['name'] ?? '').toString();
      if (_exists && data['hasPassword'] == true) {
        setState(() => _mode = 'password');
      } else {
        await _sendOtp();
      }
    } catch (e) {
      setState(() => _err = _errText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _sendOtp({bool reset = false}) async {
    final phone = _phoneCtrl.text.trim();
    if (phone.isEmpty) return;
    setState(() { _busy = true; _err = ''; _isReset = reset; });
    try {
      final data = await ApiClient.post('/auth/send-otp', {'phone': phone});
      if (data['phone'] != null) _phoneCtrl.text = data['phone'];
      _exists = data['exists'] == true || data['isNew'] == false;
      setState(() => _mode = 'otp');
    } catch (e) {
      setState(() => _err = _errText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _loginPassword() async {
    if (_passCtrl.text.isEmpty) {
      setState(() => _err = isAr ? 'أدخل كلمة المرور' : 'Please enter your password');
      return;
    }
    setState(() { _busy = true; _err = ''; });
    try {
      final data = await ApiClient.post('/auth/patient-login', {
        'phone': _phoneCtrl.text.trim(),
        'password': _passCtrl.text,
      });
      await ApiClient.setToken(data['token']);
      await widget.onAuthenticated();
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      setState(() => _err = _errText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _verifyOtp() async {
    if (_otpCtrl.text.trim().length < 4) return;
    setState(() { _busy = true; _err = ''; });
    try {
      final data = await ApiClient.post('/auth/verify-otp', {
        'phone': _phoneCtrl.text.trim(),
        'otp': _otpCtrl.text.trim(),
      });
      if (data['registered'] == true) {
        await ApiClient.setToken(data['token']);
        if (data['hasPassword'] != true || _isReset) {
          setState(() => _mode = 'set_password');
        } else {
          await widget.onAuthenticated();
          if (mounted) Navigator.pop(context, true);
        }
      } else {
        setState(() => _mode = 'register');
      }
    } catch (e) {
      setState(() => _err = _errText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _register() async {
    if (_nameCtrl.text.trim().isEmpty) {
      setState(() => _err = isAr ? 'الاسم الكامل مطلوب' : 'Full name is required');
      return;
    }
    setState(() { _busy = true; _err = ''; });
    try {
      final data = await ApiClient.post('/auth/register', {
        'phone': _phoneCtrl.text.trim(),
        'otp': _otpCtrl.text.trim(),
        'full_name': _nameCtrl.text.trim(),
        if (_dobCtrl.text.trim().isNotEmpty) 'dob': _dobCtrl.text.trim(),
        if (_gender.isNotEmpty) 'gender': _gender,
        if (_nationalityCtrl.text.trim().isNotEmpty) 'nationality': _nationalityCtrl.text.trim(),
        if (_emailCtrl.text.trim().isNotEmpty) 'email': _emailCtrl.text.trim(),
      });
      await ApiClient.setToken(data['token']);
      if (data['hasPassword'] != true) {
        setState(() => _mode = 'set_password');
      } else {
        await widget.onAuthenticated();
        if (mounted) Navigator.pop(context, true);
      }
    } catch (e) {
      setState(() => _err = _errText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _setNewPassword() async {
    if (_newPassCtrl.text.length < 6) {
      setState(() => _err = isAr ? 'كلمة المرور 6 خانات على الأقل' : 'Password must be at least 6 characters.');
      return;
    }
    if (_newPassCtrl.text != _confirmPassCtrl.text) {
      setState(() => _err = isAr ? 'كلمتا المرور غير متطابقتين' : 'Passwords do not match.');
      return;
    }
    setState(() { _busy = true; _err = ''; });
    try {
      final data = await ApiClient.post('/auth/set-password', {
        'password': _newPassCtrl.text,
        'phone': _phoneCtrl.text.trim(),
        'otp': _otpCtrl.text.trim(),
      });
      if (data['token'] != null) await ApiClient.setToken(data['token']);
      await widget.onAuthenticated();
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      setState(() => _err = _errText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _skipPassword() async {
    await widget.onAuthenticated();
    if (mounted) Navigator.pop(context, true);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(isAr ? 'تسجيل دخول المريض' : 'Patient Sign In')),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Center(
              child: Padding(
                padding: const EdgeInsets.only(bottom: 18),
                child: Image.asset('assets/brand/alo-doctor-logo-color.png', height: 42, fit: BoxFit.contain),
              ),
            ),
            if (_err.isNotEmpty)
              Container(
                padding: const EdgeInsets.all(12),
                margin: const EdgeInsets.only(bottom: 14),
                decoration: BoxDecoration(color: Colors.red.shade50, borderRadius: BorderRadius.circular(10), border: Border.all(color: Colors.red.shade200)),
                child: Text(_err, style: TextStyle(color: Colors.red.shade800)),
              ),
            if (_mode == 'phone') ...[
              Text(isAr ? 'أدخل رقم الجوال للمتابعة' : 'Enter your mobile number to continue', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
              const SizedBox(height: 12),
              TextField(
                controller: _phoneCtrl,
                keyboardType: TextInputType.phone,
                textDirection: TextDirection.ltr,
                decoration: const InputDecoration(labelText: 'Mobile (+9665XXXXXXXX or +91...)', border: OutlineInputBorder()),
              ),
              const SizedBox(height: 16),
              FilledButton(
                onPressed: _busy ? null : _checkPhone,
                child: _busy
                    ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                    : Text(isAr ? 'متابعة ←' : 'Continue →'),
              ),
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: _busy ? null : () => _sendOtp(reset: false),
                icon: const Icon(Icons.chat_outlined),
                label: Text(isAr ? 'تسجيل الدخول برمز واتساب' : 'Sign in with WhatsApp OTP'),
              ),
            ] else if (_mode == 'password') ...[
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Expanded(
                    child: Text('${isAr ? 'مرحبًا' : 'Signing in as:'} ${_patientName.isNotEmpty ? _patientName : _phoneCtrl.text}', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                  ),
                  TextButton(onPressed: () => setState(() { _mode = 'phone'; _passCtrl.clear(); _err = ''; }), child: Text(isAr ? 'تغيير الرقم' : 'Change Phone')),
                ],
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _passCtrl,
                obscureText: true,
                decoration: InputDecoration(labelText: isAr ? 'كلمة المرور' : 'Password', border: const OutlineInputBorder()),
              ),
              const SizedBox(height: 16),
              FilledButton(onPressed: _busy ? null : _loginPassword, child: Text(isAr ? 'تسجيل الدخول' : 'Sign In')),
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: _busy ? null : () => _sendOtp(reset: true),
                icon: const Icon(Icons.vpn_key_outlined),
                label: Text(isAr ? 'نسيت كلمة المرور؟ إعادة التعيين عبر OTP' : 'Forgot password? Reset via OTP'),
              ),
            ] else if (_mode == 'otp') ...[
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(isAr ? 'تحقق من رمز واتساب' : 'Verify WhatsApp OTP', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
                  TextButton(onPressed: () => setState(() { _mode = 'phone'; _otpCtrl.clear(); _err = ''; }), child: Text(isAr ? 'تغيير الرقم' : 'Change Phone')),
                ],
              ),
              Text(isAr ? 'تم إرسال الرمز إلى ${_phoneCtrl.text}' : 'Verification code sent to ${_phoneCtrl.text} via WhatsApp.', style: const TextStyle(color: Colors.grey)),
              const SizedBox(height: 12),
              TextField(
                controller: _otpCtrl,
                keyboardType: TextInputType.number,
                textDirection: TextDirection.ltr,
                maxLength: 6,
                decoration: InputDecoration(labelText: isAr ? 'رمز التحقق (OTP)' : '6-digit OTP Code', border: const OutlineInputBorder()),
              ),
              const SizedBox(height: 12),
              FilledButton(onPressed: _busy ? null : _verifyOtp, child: Text(isAr ? 'تأكيد ومتابعة' : 'Verify & Continue')),
              TextButton(onPressed: _busy ? null : () => _sendOtp(reset: _isReset), child: Text(isAr ? 'إعادة إرسال الرمز' : 'Resend OTP')),
            ] else if (_mode == 'register') ...[
              Text(isAr ? 'إنشاء ملف مريض جديد' : 'Create Your Patient Profile', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
              const SizedBox(height: 12),
              TextField(controller: _nameCtrl, decoration: InputDecoration(labelText: isAr ? 'الاسم الكامل *' : 'Full Name *', border: const OutlineInputBorder())),
              const SizedBox(height: 10),
              TextField(controller: _dobCtrl, decoration: InputDecoration(labelText: isAr ? 'تاريخ الميلاد (YYYY-MM-DD)' : 'Date of Birth (YYYY-MM-DD)', border: const OutlineInputBorder())),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                initialValue: _gender.isEmpty ? null : _gender,
                decoration: InputDecoration(labelText: isAr ? 'الجنس' : 'Gender', border: const OutlineInputBorder()),
                items: const [
                  DropdownMenuItem(value: 'MALE', child: Text('Male')),
                  DropdownMenuItem(value: 'FEMALE', child: Text('Female')),
                ],
                onChanged: (v) => setState(() => _gender = v ?? ''),
              ),
              const SizedBox(height: 10),
              TextField(controller: _nationalityCtrl, decoration: InputDecoration(labelText: isAr ? 'الجنسية' : 'Nationality', border: const OutlineInputBorder())),
              const SizedBox(height: 10),
              TextField(controller: _emailCtrl, keyboardType: TextInputType.emailAddress, decoration: InputDecoration(labelText: isAr ? 'البريد الإلكتروني (اختياري)' : 'Email (optional)', border: const OutlineInputBorder())),
              const SizedBox(height: 16),
              FilledButton(onPressed: _busy ? null : _register, child: Text(isAr ? 'تسجيل ومتابعة' : 'Complete Registration →')),
            ] else if (_mode == 'set_password') ...[
              Container(
                padding: const EdgeInsets.all(12),
                margin: const EdgeInsets.only(bottom: 14),
                decoration: BoxDecoration(color: const Color(0xFFF0FDF4), borderRadius: BorderRadius.circular(10), border: Border.all(color: const Color(0xFF86EFAC))),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      _isReset
                          ? (isAr ? 'إعادة تعيين كلمة المرور' : 'Reset Your Account Password')
                          : (isAr ? 'تعيين كلمة مرور لحسابك' : 'Set Your Account Password'),
                      style: const TextStyle(fontWeight: FontWeight.bold, color: Color(0xFF166534), fontSize: 15),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      _isReset
                          ? (isAr ? 'أدخل كلمة المرور الجديدة لاستبدال القديمة.' : 'Enter your new password below. Your old password will be replaced immediately.')
                          : (isAr ? 'عيّن كلمة مرور لتسجيل الدخول مباشرة في المرة القادمة بدون انتظار رمز واتساب.' : 'Set a password now so you can sign in directly next time without waiting for a WhatsApp OTP!'),
                      style: const TextStyle(fontSize: 12.5, color: Color(0xFF334155)),
                    ),
                  ],
                ),
              ),
              TextField(
                controller: _newPassCtrl,
                obscureText: true,
                decoration: InputDecoration(labelText: isAr ? 'كلمة المرور الجديدة (6 خانات على الأقل)' : 'New Password (min 6 characters)', border: const OutlineInputBorder()),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _confirmPassCtrl,
                obscureText: true,
                decoration: InputDecoration(labelText: isAr ? 'تأكيد كلمة المرور' : 'Confirm Password', border: const OutlineInputBorder()),
              ),
              const SizedBox(height: 16),
              FilledButton(
                onPressed: _busy ? null : _setNewPassword,
                child: Text(_isReset ? (isAr ? 'حفظ كلمة المرور والدخول' : 'Reset Password & Sign In') : (isAr ? 'حفظ والدخول' : 'Save Password & Continue')),
              ),
              if (!_isReset)
                TextButton(
                  onPressed: _busy ? null : _skipPassword,
                  child: Text(isAr ? 'تخطي الآن (استخدام OTP لاحقًا)' : 'Skip for now (use OTP next time)'),
                ),
            ],
          ],
        ),
      ),
    );
  }
}
