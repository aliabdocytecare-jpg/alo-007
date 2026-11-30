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
  final _emailCtrl = TextEditingController();
  final _newPassCtrl = TextEditingController();

  String _mode = 'phone'; // phone | password | otp | register | set_password
  bool _exists = false;
  bool _isReset = false;
  String _patientName = '';
  String _err = '';
  bool _busy = false;

  bool get isAr => widget.lang == 'ar';

  Future<void> _checkPhone() async {
    final phone = _phoneCtrl.text.trim();
    if (phone.isEmpty) return;
    setState(() { _busy = true; _err = ''; });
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
      setState(() => _err = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _sendOtp({bool reset = false}) async {
    setState(() { _busy = true; _err = ''; _isReset = reset; });
    try {
      final data = await ApiClient.post('/auth/send-otp', {'phone': _phoneCtrl.text.trim()});
      if (data['phone'] != null) _phoneCtrl.text = data['phone'];
      _exists = data['exists'] == true || data['isNew'] == false;
      setState(() => _mode = 'otp');
    } catch (e) {
      setState(() => _err = e.toString());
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
      setState(() => _err = e.toString());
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
        if (_isReset) {
          setState(() => _mode = 'set_password');
        } else {
          await widget.onAuthenticated();
          if (mounted) Navigator.pop(context, true);
        }
      } else {
        setState(() => _mode = 'register');
      }
    } catch (e) {
      setState(() => _err = e.toString());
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
        'email': _emailCtrl.text.trim(),
      });
      await ApiClient.setToken(data['token']);
      await widget.onAuthenticated();
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      setState(() => _err = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _setNewPassword() async {
    if (_newPassCtrl.text.length < 6) {
      setState(() => _err = isAr ? 'كلمة المرور 6 خانات على الأقل' : 'Password must be at least 6 characters');
      return;
    }
    setState(() { _busy = true; _err = ''; });
    try {
      final data = await ApiClient.post('/auth/set-password', {'password': _newPassCtrl.text});
      if (data['token'] != null) await ApiClient.setToken(data['token']);
      await widget.onAuthenticated();
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      setState(() => _err = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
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
                child: _busy ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white)) : Text(isAr ? 'متابعة' : 'Continue'),
              ),
            ] else if (_mode == 'password') ...[
              Text('${isAr ? 'مرحبًا' : 'Welcome'}, $_patientName', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
              const SizedBox(height: 12),
              TextField(
                controller: _passCtrl,
                obscureText: true,
                decoration: InputDecoration(labelText: isAr ? 'كلمة المرور' : 'Password', border: const OutlineInputBorder()),
              ),
              const SizedBox(height: 16),
              FilledButton(onPressed: _busy ? null : _loginPassword, child: Text(isAr ? 'دخول' : 'Sign In')),
              TextButton(onPressed: _busy ? null : () => _sendOtp(reset: true), child: Text(isAr ? 'نسيت كلمة المرور / دخول برمز واتساب' : 'Forgot password / Login via WhatsApp OTP')),
              TextButton(onPressed: () => setState(() { _mode = 'phone'; _err = ''; }), child: Text(isAr ? 'تغيير الرقم' : 'Change number')),
            ] else if (_mode == 'otp') ...[
              Text(isAr ? 'تم إرسال رمز التحقق عبر واتساب إلى ${_phoneCtrl.text}' : 'WhatsApp OTP sent to ${_phoneCtrl.text}', style: const TextStyle(fontWeight: FontWeight.w600)),
              const SizedBox(height: 12),
              TextField(
                controller: _otpCtrl,
                keyboardType: TextInputType.number,
                textDirection: TextDirection.ltr,
                decoration: InputDecoration(labelText: isAr ? 'رمز التحقق (OTP)' : 'OTP Code', border: const OutlineInputBorder()),
              ),
              const SizedBox(height: 16),
              FilledButton(onPressed: _busy ? null : _verifyOtp, child: Text(isAr ? 'تأكيد' : 'Verify OTP')),
              TextButton(onPressed: () => setState(() { _mode = 'phone'; _err = ''; }), child: Text(isAr ? 'تغيير الرقم' : 'Change number')),
            ] else if (_mode == 'register') ...[
              Text(isAr ? 'إنشاء ملف مريض جديد' : 'Create Your Patient Profile', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
              const SizedBox(height: 12),
              TextField(controller: _nameCtrl, decoration: InputDecoration(labelText: isAr ? 'الاسم الكامل *' : 'Full Name *', border: const OutlineInputBorder())),
              const SizedBox(height: 12),
              TextField(controller: _emailCtrl, keyboardType: TextInputType.emailAddress, decoration: InputDecoration(labelText: isAr ? 'البريد الإلكتروني (اختياري)' : 'Email (optional)', border: const OutlineInputBorder())),
              const SizedBox(height: 16),
              FilledButton(onPressed: _busy ? null : _register, child: Text(isAr ? 'تسجيل ودخول' : 'Complete Registration')),
            ] else if (_mode == 'set_password') ...[
              Text(isAr ? 'تعيين كلمة مرور جديدة' : 'Set New Password', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
              const SizedBox(height: 12),
              TextField(controller: _newPassCtrl, obscureText: true, decoration: InputDecoration(labelText: isAr ? 'كلمة المرور الجديدة' : 'New Password', border: const OutlineInputBorder())),
              const SizedBox(height: 16),
              FilledButton(onPressed: _busy ? null : _setNewPassword, child: Text(isAr ? 'حفظ والدخول' : 'Save & Continue')),
            ],
          ],
        ),
      ),
    );
  }
}
