import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import '../services/api_client.dart';

class BookScreen extends StatefulWidget {
  final String lang;
  final String serviceType; // 'CONSULTATION' | 'GMO'
  final String? parentCaseId;
  const BookScreen({super.key, required this.lang, required this.serviceType, this.parentCaseId});

  @override
  State<BookScreen> createState() => _BookScreenState();
}

class _BookScreenState extends State<BookScreen> {
  final _reasonCtrl = TextEditingController();
  final _symptomsCtrl = TextEditingController();
  final _medsCtrl = TextEditingController();
  final _allergiesCtrl = TextEditingController();
  final _diagCtrl = TextEditingController();

  List<dynamic> _specialties = [];
  String? _specialty;
  String? _purpose;
  bool _consent = false;
  bool _emergency = false;
  List<PlatformFile> _files = [];
  bool _loading = true;
  bool _busy = false;
  String _err = '';
  Map<String, dynamic>? _created;

  bool get isAr => widget.lang == 'ar';

  static const _purposes = [
    'Diagnosis Confirmation',
    'Treatment Plan Review',
    'Surgery Assessment',
    'Treatment Options Review',
    'Complex Case Review',
    'Additional / Second Opinion',
  ];

  @override
  void initState() {
    super.initState();
    _loadCatalog();
  }

  Future<void> _loadCatalog() async {
    try {
      final data = await ApiClient.get('/catalog');
      setState(() {
        _specialties = (data['specialties'] as List?) ?? [];
        _loading = false;
      });
    } catch (e) {
      setState(() { _err = e.toString(); _loading = false; });
    }
  }

  Future<void> _pickFiles() async {
    final files = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: ['pdf', 'jpg', 'jpeg', 'png', 'docx']);
    if (files.isNotEmpty) setState(() => _files = [..._files, ...files]);
  }

  Future<void> _submit() async {
    if (_emergency) {
      setState(() => _err = isAr ? 'يرجى الاتصال بـ 997 فوراً للحالات الطارئة.' : 'For acute emergencies, please call 997 immediately.');
      return;
    }
    if (_reasonCtrl.text.trim().isEmpty) {
      setState(() => _err = isAr ? 'يرجى كتابة سبب الطلب' : 'Please describe the reason for your request.');
      return;
    }
    if (widget.serviceType == 'GMO' && (_purpose == null || !_consent)) {
      setState(() => _err = isAr ? 'يرجى اختيار الغرض والموافقة' : 'Please select the purpose and confirm consent.');
      return;
    }
    setState(() { _busy = true; _err = ''; });
    try {
      final created = await ApiClient.post('/cases', {
        'service_type': widget.serviceType,
        'service_subtype': widget.serviceType == 'CONSULTATION' ? (widget.parentCaseId != null ? 'FOLLOW_UP' : 'ONLINE') : null,
        'parent_case_id': widget.parentCaseId,
        'specialty': _specialty,
        'purpose': widget.serviceType == 'GMO' ? _purpose : null,
        'reason': _reasonCtrl.text.trim(),
        'history': {
          'symptoms': _symptomsCtrl.text.trim(),
          'medications': _medsCtrl.text.trim(),
          'allergies': _allergiesCtrl.text.trim(),
          'diagnosis': _diagCtrl.text.trim(),
        },
      });
      for (final f in _files) {
        if (f.path != null) {
          await ApiClient.uploadFile('/cases/${created['id']}/documents', f.path!, f.name);
        }
      }
      setState(() => _created = Map<String, dynamic>.from(created));
    } catch (e) {
      setState(() => _err = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final title = widget.serviceType == 'GMO'
        ? (isAr ? 'طلب رأي طبي ثانٍ' : 'Medical Opinion (Second Opinion)')
        : (isAr ? 'حجز استشارة عبر الإنترنت' : 'Book Online Consultation');

    if (_created != null) {
      return Scaffold(
        appBar: AppBar(title: Text(title)),
        body: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              const Icon(Icons.check_circle, color: Colors.green, size: 64),
              const SizedBox(height: 16),
              Text(isAr ? 'تم استلام طلبك بنجاح!' : 'Case Submitted Successfully!', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold)),
              const SizedBox(height: 8),
              Text('${isAr ? 'رقم الحالة:' : 'Case ID:'} ${_created!['case_number']}', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: Color(0xFF0D3B3E))),
              const SizedBox(height: 24),
              FilledButton(onPressed: () => Navigator.pop(context, true), child: Text(isAr ? 'العودة للرئيسية' : 'Back to Home')),
            ],
          ),
        ),
      );
    }

    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : SingleChildScrollView(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (_err.isNotEmpty)
                    Container(
                      padding: const EdgeInsets.all(12),
                      margin: const EdgeInsets.only(bottom: 12),
                      decoration: BoxDecoration(color: Colors.red.shade50, borderRadius: BorderRadius.circular(10)),
                      child: Text(_err, style: TextStyle(color: Colors.red.shade800)),
                    ),
                  if (widget.serviceType == 'CONSULTATION') ...[
                    InputDecorator(
                      decoration: InputDecoration(labelText: isAr ? 'نوع الاستشارة' : 'Consultation Type', border: const OutlineInputBorder()),
                      child: Text(isAr ? 'استشارة عبر الإنترنت (الزيارة الحضورية: قريبًا)' : 'Online Consultation (In-Person: Coming Soon)'),
                    ),
                    const SizedBox(height: 12),
                  ],
                  DropdownButtonFormField<String>(
                    initialValue: _specialty,
                    decoration: InputDecoration(labelText: isAr ? 'التخصص الطبي' : 'Specialty', border: const OutlineInputBorder()),
                    items: _specialties.map((s) {
                      final nameEn = (s['name_en'] ?? '').toString();
                      final nameAr = (s['name_ar'] ?? '').toString();
                      return DropdownMenuItem(value: nameEn, child: Text(isAr && nameAr.isNotEmpty ? nameAr : nameEn));
                    }).toList(),
                    onChanged: (v) => setState(() => _specialty = v),
                  ),
                  const SizedBox(height: 12),
                  if (widget.serviceType == 'GMO') ...[
                    DropdownButtonFormField<String>(
                      initialValue: _purpose,
                      decoration: InputDecoration(labelText: isAr ? 'الغرض من الرأي الطبي *' : 'Purpose of Opinion *', border: const OutlineInputBorder()),
                      items: _purposes.map((p) => DropdownMenuItem(value: p, child: Text(p))).toList(),
                      onChanged: (v) => setState(() => _purpose = v),
                    ),
                    const SizedBox(height: 12),
                  ],
                  TextField(controller: _reasonCtrl, maxLines: 3, decoration: InputDecoration(labelText: isAr ? 'سبب الطلب / الشكوى *' : 'Reason / Chief Complaint *', border: const OutlineInputBorder())),
                  const SizedBox(height: 12),
                  TextField(controller: _symptomsCtrl, decoration: InputDecoration(labelText: isAr ? 'الأعراض' : 'Symptoms', border: const OutlineInputBorder())),
                  const SizedBox(height: 12),
                  TextField(controller: _medsCtrl, decoration: InputDecoration(labelText: isAr ? 'الأدوية الحالية' : 'Current Medications', border: const OutlineInputBorder())),
                  const SizedBox(height: 12),
                  TextField(controller: _allergiesCtrl, decoration: InputDecoration(labelText: isAr ? 'الحساسية' : 'Allergies', border: const OutlineInputBorder())),
                  const SizedBox(height: 12),
                  TextField(controller: _diagCtrl, decoration: InputDecoration(labelText: isAr ? 'التشخيص الحالي' : 'Current Diagnosis', border: const OutlineInputBorder())),
                  const SizedBox(height: 14),
                  OutlinedButton.icon(
                    onPressed: _pickFiles,
                    icon: const Icon(Icons.upload_file),
                    label: Text('${isAr ? 'إرفاق تقارير طبية' : 'Attach Medical Reports'} (${_files.length})'),
                  ),
                  if (widget.serviceType == 'GMO')
                    CheckboxListTile(
                      value: _consent,
                      onChanged: (v) => setState(() => _consent = v == true),
                      title: Text(isAr ? 'أوافق على مشاركة السجلات الطبية للمراجعة' : 'I consent to sharing my medical records for specialist review'),
                    ),
                  CheckboxListTile(
                    value: _emergency,
                    onChanged: (v) => setState(() => _emergency = v == true),
                    title: Text(isAr ? 'أعاني من حالة طبية طارئة حادة (اتصل بـ 997)' : 'I am experiencing an acute medical emergency (Call 997)', style: TextStyle(color: Colors.red.shade700)),
                  ),
                  const SizedBox(height: 12),
                  FilledButton(
                    onPressed: (_busy || _emergency) ? null : _submit,
                    child: _busy
                        ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                        : Text(isAr ? 'إرسال الطلب' : 'Submit Request'),
                  ),
                ],
              ),
            ),
    );
  }
}
