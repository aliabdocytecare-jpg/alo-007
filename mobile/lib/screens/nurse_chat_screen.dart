import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import '../services/api_client.dart';

class NurseChatScreen extends StatefulWidget {
  final String lang;
  final Map<String, dynamic>? profile;
  final VoidCallback? onBookConsultation;

  const NurseChatScreen({
    super.key,
    required this.lang,
    required this.profile,
    this.onBookConsultation,
  });

  @override
  State<NurseChatScreen> createState() => _NurseChatScreenState();
}

class _NurseChatScreenState extends State<NurseChatScreen> {
  static const _storage = FlutterSecureStorage();
  static const _tokenKey = 'alo_nurse_chat_token';

  final _nameCtrl = TextEditingController();
  final _phoneCtrl = TextEditingController();
  final _questionCtrl = TextEditingController();
  final _msgCtrl = TextEditingController();
  final _scrollCtrl = ScrollController();

  String _chatToken = '';
  Map<String, dynamic>? _liveChat;
  List<Map<String, dynamic>> _messages = [];
  bool _loadingInitial = true;
  bool _busy = false;
  String _err = '';
  Timer? _pollTimer;

  bool get isAr => widget.lang == 'ar';

  @override
  void initState() {
    super.initState();
    _nameCtrl.text = (widget.profile?['full_name'] ?? '').toString();
    _phoneCtrl.text = (widget.profile?['phone'] ?? '').toString();
    _restoreChat();
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    _nameCtrl.dispose();
    _phoneCtrl.dispose();
    _questionCtrl.dispose();
    _msgCtrl.dispose();
    _scrollCtrl.dispose();
    super.dispose();
  }

  Future<void> _restoreChat() async {
    try {
      final saved = await _storage.read(key: _tokenKey);
      if (saved != null && saved.isNotEmpty) {
        _chatToken = saved;
        await _fetchChat();
        _startPolling();
      }
    } catch (_) {
      await _storage.delete(key: _tokenKey);
      _chatToken = '';
      _liveChat = null;
      _messages = [];
    } finally {
      if (mounted) setState(() => _loadingInitial = false);
    }
  }

  void _startPolling() {
    _pollTimer?.cancel();
    _pollTimer = Timer.periodic(const Duration(seconds: 3), (_) {
      if (_chatToken.isNotEmpty && mounted) {
        _fetchChat(silent: true);
      }
    });
  }

  Future<void> _fetchChat({bool silent = false}) async {
    if (_chatToken.isEmpty) return;
    try {
      final data = await ApiClient.get('/public/nurse-chat/$_chatToken');
      if (!mounted) return;
      final rawMsgs = (data['messages'] as List?) ?? [];
      setState(() {
        _liveChat = data['chat'] is Map ? Map<String, dynamic>.from(data['chat']) : null;
        _messages = rawMsgs.whereType<Map>().map((m) => Map<String, dynamic>.from(m)).toList();
      });
      _scrollToBottom();
    } catch (e) {
      if (!silent && mounted) {
        await _storage.delete(key: _tokenKey);
        setState(() {
          _chatToken = '';
          _liveChat = null;
          _messages = [];
        });
      }
    }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollCtrl.hasClients) {
        _scrollCtrl.animateTo(
          _scrollCtrl.position.maxScrollExtent,
          duration: const Duration(milliseconds: 220),
          curve: Curves.easeOut,
        );
      }
    });
  }

  Future<void> _startLiveChat() async {
    final name = _nameCtrl.text.trim();
    final phone = _phoneCtrl.text.trim();
    final question = _questionCtrl.text.trim();
    if (name.isEmpty || phone.isEmpty || question.isEmpty) {
      setState(() => _err = isAr ? 'يرجى تعبئة جميع الحقول المطلوبة' : 'Please fill all required fields.');
      return;
    }
    setState(() { _busy = true; _err = ''; });
    try {
      final data = await ApiClient.post('/public/nurse-chat/start', {
        'full_name': name,
        'phone': phone,
        'message': question,
      });
      final token = (data['chat_token'] ?? '').toString();
      if (token.isNotEmpty) {
        await _storage.write(key: _tokenKey, value: token);
      }
      if (!mounted) return;
      final rawMsgs = (data['messages'] as List?) ?? [];
      setState(() {
        _chatToken = token;
        _liveChat = data['chat'] is Map ? Map<String, dynamic>.from(data['chat']) : null;
        _messages = rawMsgs.whereType<Map>().map((m) => Map<String, dynamic>.from(m)).toList();
        _questionCtrl.clear();
      });
      _startPolling();
      _scrollToBottom();
    } catch (e) {
      if (!mounted) return;
      setState(() => _err = e is ApiException ? e.localized(widget.lang) : e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _sendMessage() async {
    final text = _msgCtrl.text.trim();
    if (text.isEmpty || _chatToken.isEmpty || _busy) return;
    setState(() { _busy = true; _err = ''; });
    try {
      final data = await ApiClient.post('/public/nurse-chat/$_chatToken/messages', {'body': text});
      _msgCtrl.clear();
      if (!mounted) return;
      setState(() {
        if (data['chat'] is Map) _liveChat = Map<String, dynamic>.from(data['chat']);
        if (data['message'] is Map) {
          final msg = Map<String, dynamic>.from(data['message']);
          if (!_messages.any((m) => m['id'] == msg['id'])) {
            _messages = [..._messages, msg];
          }
        }
      });
      _scrollToBottom();
    } catch (e) {
      if (!mounted) return;
      setState(() => _err = e is ApiException ? e.localized(widget.lang) : e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _resetChat() async {
    _pollTimer?.cancel();
    await _storage.delete(key: _tokenKey);
    if (!mounted) return;
    setState(() {
      _chatToken = '';
      _liveChat = null;
      _messages = [];
      _msgCtrl.clear();
      _err = '';
    });
  }

  String _fmtTime(dynamic iso) {
    if (iso == null) return '';
    final d = DateTime.tryParse(iso.toString())?.toLocal();
    if (d == null) return '';
    final hh = d.hour.toString().padLeft(2, '0');
    final mi = d.minute.toString().padLeft(2, '0');
    return '$hh:$mi';
  }

  @override
  Widget build(BuildContext context) {
    final isChatActive = _liveChat != null && _chatToken.isNotEmpty;
    final title = isChatActive
        ? (isAr ? 'تحدث مع الممرضة — محادثة مباشرة' : 'Talk to the Nurse — Live Chat')
        : (isAr ? 'لست متأكدًا؟ تحدث مع الممرضة' : 'Not sure? Talk to the nurse');

    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: _loadingInitial
          ? const Center(child: CircularProgressIndicator())
          : isChatActive
              ? _buildLiveChatUi()
              : _buildStartForm(),
    );
  }

  Widget _buildStartForm() {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: const Color(0xFF037B7E).withValues(alpha: 0.08),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Row(
              children: [
                const Icon(Icons.support_agent, color: Color(0xFF037B7E), size: 28),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    isAr
                        ? 'ابدأ محادثة مباشرة مع الممرضة لمساعدتك في اختيار الخدمة المناسبة.'
                        : 'Start a live chat with our nurse to help you choose the right service.',
                    style: const TextStyle(fontSize: 13, color: Color(0xFF062B62)),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          if (_err.isNotEmpty)
            Container(
              padding: const EdgeInsets.all(12),
              margin: const EdgeInsets.only(bottom: 12),
              decoration: BoxDecoration(color: Colors.red.shade50, borderRadius: BorderRadius.circular(10)),
              child: Text(_err, style: TextStyle(color: Colors.red.shade800)),
            ),
          TextField(
            controller: _nameCtrl,
            decoration: InputDecoration(
              labelText: isAr ? 'اسم المريض *' : 'Patient Name *',
              border: const OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _phoneCtrl,
            keyboardType: TextInputType.phone,
            textDirection: TextDirection.ltr,
            decoration: InputDecoration(
              labelText: isAr ? 'رقم الجوال (+966... / +91...) *' : 'Mobile (+966... / +91...) *',
              border: const OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _questionCtrl,
            maxLines: 3,
            decoration: InputDecoration(
              labelText: isAr ? 'سؤالك أو استفسارك *' : 'Your Question *',
              border: const OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 18),
          FilledButton.icon(
            onPressed: _busy ? null : _startLiveChat,
            icon: _busy
                ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                : const Icon(Icons.chat_bubble_outline),
            label: Text(isAr ? 'بدء المحادثة المباشرة' : 'Start Live Chat'),
          ),
        ],
      ),
    );
  }

  Widget _buildLiveChatUi() {
    final chat = _liveChat!;
    final chatNumber = (chat['chat_number'] ?? '').toString();
    final patientName = (chat['full_name'] ?? _nameCtrl.text).toString();
    final phone = (chat['phone'] ?? _phoneCtrl.text).toString();
    final nurseName = (chat['nurse_name'] ?? '').toString();
    final status = (chat['status'] ?? 'open').toString();
    final isClosed = status == 'closed';

    return Column(
      children: [
        Container(
          width: double.infinity,
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          decoration: BoxDecoration(
            color: Colors.white,
            border: Border(bottom: BorderSide(color: Colors.grey.shade200)),
          ),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Text(patientName, style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 14)),
                        const SizedBox(width: 8),
                        Text(phone, textDirection: TextDirection.ltr, style: const TextStyle(fontSize: 12, color: Colors.black54)),
                      ],
                    ),
                    const SizedBox(height: 2),
                    Text(
                      nurseName.isNotEmpty
                          ? '$chatNumber · ${isAr ? 'متصل مع: $nurseName' : 'Connected: $nurseName'}'
                          : '$chatNumber · ${isAr ? 'بانتظار رد الممرضة أو الاتصال...' : 'Waiting for nurse reply or call...'}',
                      style: const TextStyle(fontSize: 12, color: Colors.black54),
                    ),
                  ],
                ),
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: isClosed ? Colors.grey.shade200 : const Color(0xFFE6F9F0),
                  borderRadius: BorderRadius.circular(20),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(Icons.circle, size: 8, color: isClosed ? Colors.grey : Colors.green),
                    const SizedBox(width: 5),
                    Text(
                      isClosed ? (isAr ? 'مغلق' : 'Closed') : (isAr ? 'مباشر' : 'Live'),
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        color: isClosed ? Colors.grey.shade700 : Colors.green.shade800,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        if (_err.isNotEmpty)
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(10),
            color: Colors.red.shade50,
            child: Text(_err, style: TextStyle(color: Colors.red.shade800, fontSize: 12)),
          ),
        Expanded(
          child: ListView.builder(
            controller: _scrollCtrl,
            padding: const EdgeInsets.all(14),
            itemCount: _messages.length,
            itemBuilder: (_, i) {
              final m = _messages[i];
              final senderType = (m['sender_type'] ?? 'system').toString();
              final body = (m['body'] ?? '').toString();
              final senderName = (m['sender_name'] ?? senderType).toString();
              final time = _fmtTime(m['created_at']);

              if (senderType == 'system') {
                return Center(
                  child: Container(
                    margin: const EdgeInsets.symmetric(vertical: 6),
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                    decoration: BoxDecoration(
                      color: Colors.grey.shade200,
                      borderRadius: BorderRadius.circular(14),
                    ),
                    child: Text(body, textAlign: TextAlign.center, style: const TextStyle(fontSize: 12, color: Colors.black87)),
                  ),
                );
              }

              final isPatient = senderType == 'patient';
              return Align(
                alignment: isPatient ? AlignmentDirectional.centerEnd : AlignmentDirectional.centerStart,
                child: Container(
                  margin: const EdgeInsets.symmetric(vertical: 4),
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.78),
                  decoration: BoxDecoration(
                    color: isPatient ? const Color(0xFF037B7E) : Colors.white,
                    borderRadius: BorderRadius.circular(14),
                    border: isPatient ? null : Border.all(color: Colors.grey.shade300),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        body,
                        style: TextStyle(color: isPatient ? Colors.white : Colors.black87, fontSize: 14),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '$senderName${time.isNotEmpty ? ' · $time' : ''}',
                        style: TextStyle(
                          fontSize: 10,
                          color: isPatient ? Colors.white70 : Colors.black45,
                        ),
                      ),
                    ],
                  ),
                ),
              );
            },
          ),
        ),
        SafeArea(
          top: false,
          child: Container(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 10),
            decoration: BoxDecoration(
              color: Colors.white,
              border: Border(top: BorderSide(color: Colors.grey.shade200)),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (!isClosed)
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: _msgCtrl,
                          textInputAction: TextInputAction.send,
                          onSubmitted: (_) => _sendMessage(),
                          decoration: InputDecoration(
                            hintText: isAr ? 'اكتب رسالتك للممرضة...' : 'Type your message...',
                            isDense: true,
                            contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                            border: OutlineInputBorder(borderRadius: BorderRadius.circular(24)),
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      FilledButton(
                        onPressed: _busy ? null : _sendMessage,
                        style: FilledButton.styleFrom(
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
                          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
                        ),
                        child: _busy
                            ? const SizedBox(height: 16, width: 16, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                            : Text(isAr ? 'إرسال' : 'Send'),
                      ),
                    ],
                  ),
                const SizedBox(height: 6),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    if (widget.onBookConsultation != null)
                      TextButton(
                        onPressed: () {
                          Navigator.pop(context);
                          widget.onBookConsultation!();
                        },
                        child: Text(
                          isAr ? 'جاهز للحجز؟ احجز استشارة' : 'Ready to book? Book Consultation',
                          style: const TextStyle(fontSize: 12),
                        ),
                      )
                    else
                      const SizedBox.shrink(),
                    TextButton(
                      onPressed: _resetChat,
                      child: Text(
                        isAr ? 'محادثة جديدة' : 'New Chat',
                        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}
