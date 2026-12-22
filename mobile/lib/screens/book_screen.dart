import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import '../services/api_client.dart';
import 'case_detail_screen.dart';

class BookScreen extends StatefulWidget {
  final String lang;
  final String serviceType; // 'CONSULTATION' | 'GMO' | 'WALK_IN'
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
  List<dynamic> _doctors = [];
  List<dynamic> _intlSpecialists = [];
  List<dynamic> _hospitals = [];
  List<dynamic> _walkinSlots = [];
  String? _hospitalId;
  String? _slotId;
  DateTime? _walkinDateTime;
  bool _walkinLoading = false;
  String? _specialty;
  String? _doctorId;
  DateTime? _preferredDateTime;
  String? _purpose;
  bool _consent = false;
  bool _emergency = false;
  List<PlatformFile> _files = [];
  int _step = 1;
  bool _loading = true;
  bool _busy = false;
  String _err = '';
  Map<String, dynamic>? _created;

  bool get isAr => widget.lang == 'ar';
  bool get isGmo => widget.serviceType == 'GMO';
  bool get isWalkIn => widget.serviceType == 'WALK_IN';

  static const List<Map<String, String>> _purposes = [
    {'value': 'Diagnosis Confirmation', 'en': 'Diagnosis Confirmation', 'ar': 'تأكيد التشخيص'},
    {'value': 'Treatment Plan Review', 'en': 'Treatment Plan Review', 'ar': 'مراجعة خطة العلاج'},
    {'value': 'Surgery Assessment', 'en': 'Surgery Assessment', 'ar': 'تقييم الجراحة'},
    {'value': 'Treatment Options Review', 'en': 'Treatment Options Review', 'ar': 'مراجعة خيارات العلاج'},
    {'value': 'Complex Case Review', 'en': 'Complex Case Review', 'ar': 'مراجعة حالة معقدة'},
    {'value': 'Additional / Second Opinion', 'en': 'Additional / Second Opinion', 'ar': 'رأي طبي إضافي / ثانٍ'},
  ];

  @override
  void initState() {
    super.initState();
    _loadCatalog();
  }

  @override
  void dispose() {
    _reasonCtrl.dispose();
    _symptomsCtrl.dispose();
    _medsCtrl.dispose();
    _allergiesCtrl.dispose();
    _diagCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadCatalog() async {
    try {
      if (isWalkIn) {
        final data = await ApiClient.get('/public/hospitals');
        if (!mounted) return;
        setState(() {
          _hospitals = (data['hospitals'] as List?) ?? [];
          _loading = false;
        });
        return;
      }
      final data = await ApiClient.get('/catalog');
      if (!mounted) return;
      setState(() {
        _specialties = (data['specialties'] as List?) ?? [];
        _doctors = (data['doctors'] as List?) ?? [];
        _intlSpecialists = (data['intl_specialists'] as List?) ?? [];
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _err = e is ApiException ? e.localized(widget.lang) : e.toString();
        _loading = false;
      });
    }
  }

  Future<void> _loadHospitalOptions(String hospitalId) async {
    setState(() {
      _hospitalId = hospitalId;
      _specialty = null;
      _doctorId = null;
      _slotId = null;
      _walkinSlots = [];
      _walkinLoading = true;
      _err = '';
    });
    try {
      final data = await ApiClient.get('/public/hospitals/$hospitalId/options');
      if (!mounted) return;
      setState(() {
        _specialties = (data['specialties'] as List?) ?? [];
        _doctors = (data['doctors'] as List?) ?? [];
        _walkinLoading = false;
      });
      await _loadHospitalSlots();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _err = e is ApiException ? e.localized(widget.lang) : e.toString();
        _walkinLoading = false;
      });
    }
  }

  Future<void> _loadHospitalSlots() async {
    if (_hospitalId == null || _hospitalId!.isEmpty) return;
    try {
      final qp = <String>[];
      if (_doctorId != null && _doctorId!.isNotEmpty) {
        qp.add('doctor_id=${Uri.encodeQueryComponent(_doctorId!)}');
      } else if (_specialty != null && _specialty!.isNotEmpty) {
        qp.add('specialty=${Uri.encodeQueryComponent(_specialty!)}');
      }
      final qs = qp.isEmpty ? '' : '?${qp.join('&')}';
      final data = await ApiClient.get('/public/hospitals/$_hospitalId/slots$qs');
      if (!mounted) return;
      setState(() {
        _walkinSlots = (data['slots'] as List?) ?? [];
        if (_slotId != null && !_walkinSlots.any((s) => s['id']?.toString() == _slotId)) {
          _slotId = null;
        }
      });
    } catch (_) {
      if (mounted) setState(() => _walkinSlots = []);
    }
  }

  List<Map<String, dynamic>> get _filteredDoctors {
    final source = isGmo ? _intlSpecialists : _doctors;
    final normSpec = (_specialty ?? '').trim().toLowerCase();
    return source
        .whereType<Map>()
        .map((d) => Map<String, dynamic>.from(d))
        .where((d) {
          final docSpec = (d['specialty'] ?? '').toString().trim().toLowerCase();
          return normSpec.isEmpty || (isWalkIn && docSpec.isEmpty) || docSpec == normSpec;
        })
        .toList();
  }

  Map<String, dynamic>? get _selectedDoctor {
    if (_doctorId == null || _doctorId!.isEmpty) return null;
    for (final d in _filteredDoctors) {
      if (d['id']?.toString() == _doctorId) return d;
    }
    return null;
  }

  String _doctorInitials(String name) {
    final cleaned = name.replaceFirst(RegExp(r'^dr\.?\s*', caseSensitive: false), '').trim();
    final parts = cleaned.split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    if (parts.isEmpty) return 'DR';
    return parts.take(2).map((p) => p[0].toUpperCase()).join();
  }

  String _purposeLabel(String value) {
    for (final p in _purposes) {
      if (p['value'] == value) return isAr ? p['ar']! : p['en']!;
    }
    return value;
  }

  String _fmtDateTime(DateTime dt) {
    final mm = dt.month.toString().padLeft(2, '0');
    final dd = dt.day.toString().padLeft(2, '0');
    final hh = dt.hour.toString().padLeft(2, '0');
    final mi = dt.minute.toString().padLeft(2, '0');
    return '${dt.year}-$mm-$dd $hh:$mi';
  }

  Future<void> _pickPreferredDateTime() async {
    final now = DateTime.now();
    final initial = _preferredDateTime ?? now.add(const Duration(days: 1));
    final date = await showDatePicker(
      context: context,
      initialDate: initial,
      firstDate: now,
      lastDate: now.add(const Duration(days: 90)),
    );
    if (date == null || !mounted) return;
    final time = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(initial),
    );
    if (time == null || !mounted) return;
    setState(() {
      _preferredDateTime = DateTime(date.year, date.month, date.day, time.hour, time.minute);
    });
  }

  Future<void> _pickFiles() async {
    final files = await FilePicker.pickFiles(
      type: FileType.custom,
      allowedExtensions: ['pdf', 'jpg', 'jpeg', 'png', 'docx'],
    );
    if (files.isNotEmpty) setState(() => _files = [..._files, ...files]);
  }

  void _nextStep() {
    setState(() => _err = '');
    if (_step == 1 && isWalkIn) {
      if (_hospitalId == null || _hospitalId!.isEmpty) {
        setState(() => _err = isAr ? 'يرجى اختيار المستشفى أولاً' : 'Please select a hospital first.');
        return;
      }
      if (_walkinSlots.isNotEmpty && (_slotId == null || _slotId!.isEmpty)) {
        setState(() => _err = isAr ? 'يرجى اختيار موعد من الأوقات المتاحة' : 'Please select an available appointment slot.');
        return;
      }
      if (_walkinSlots.isEmpty && _walkinDateTime == null) {
        setState(() => _err = isAr ? 'يرجى تحديد التاريخ والوقت المفضلين' : 'Please choose a preferred date and time.');
        return;
      }
    }
    if (_step == 2) {
      if (isGmo && (_purpose == null || _purpose!.isEmpty)) {
        setState(() => _err = isAr ? 'يرجى اختيار الغرض من الرأي الطبي' : 'Please select the purpose of opinion.');
        return;
      }
      if (_reasonCtrl.text.trim().isEmpty) {
        setState(() => _err = isAr ? 'يرجى كتابة سبب الطلب' : 'Please describe the reason for your request.');
        return;
      }
    }
    if (_step < 4) setState(() => _step += 1);
  }

  void _prevStep() {
    setState(() => _err = '');
    if (_step > 1) setState(() => _step -= 1);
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
    if (isGmo && (_purpose == null || !_consent)) {
      setState(() => _err = isAr ? 'يرجى اختيار الغرض والموافقة' : 'Please select the purpose and confirm consent.');
      return;
    }
    setState(() { _busy = true; _err = ''; });
    try {
      if (isWalkIn) {
        final dt = _walkinDateTime ?? DateTime.now().add(const Duration(days: 1));
        final dateStr = '${dt.year}-${dt.month.toString().padLeft(2, '0')}-${dt.day.toString().padLeft(2, '0')}';
        final timeStr = '${dt.hour.toString().padLeft(2, '0')}:${dt.minute.toString().padLeft(2, '0')}';
        final res = await ApiClient.post('/walkin-bookings', {
          'hospital_id': _hospitalId,
          'requested_specialty': _specialty,
          'assigned_doctor_id': _doctorId,
          'slot_id': _slotId,
          'appointment_date': _slotId == null ? dateStr : null,
          'appointment_time': _slotId == null ? timeStr : null,
          'preferred_window': 'any',
          'symptoms': _symptomsCtrl.text.trim().isEmpty ? null : _symptomsCtrl.text.trim(),
          'reason': _reasonCtrl.text.trim(),
        });
        if (!mounted) return;
        final booking = res['booking'] is Map ? Map<String, dynamic>.from(res['booking']) : Map<String, dynamic>.from(res);
        booking['isWalkIn'] = true;
        setState(() => _created = booking);
        return;
      }

      final history = <String, dynamic>{
        'symptoms': _symptomsCtrl.text.trim(),
        'medications': _medsCtrl.text.trim(),
        'allergies': _allergiesCtrl.text.trim(),
        'diagnosis': _diagCtrl.text.trim(),
      };
      if (!isGmo && _preferredDateTime != null) {
        history['preferred_time'] = _preferredDateTime!.toUtc().toIso8601String();
      }
      if (_doctorId != null && _doctorId!.isNotEmpty) {
        history['preferred_doctor_id'] = _doctorId;
      }

      final created = await ApiClient.post('/cases', {
        'service_type': widget.serviceType,
        'service_subtype': isGmo ? null : (widget.parentCaseId != null ? 'FOLLOW_UP' : 'ONLINE'),
        'parent_case_id': widget.parentCaseId,
        'specialty': _specialty,
        'purpose': isGmo ? _purpose : null,
        'reason': _reasonCtrl.text.trim(),
        'history': history,
      });
      for (final f in _files) {
        if (f.path != null) {
          await ApiClient.uploadFile('/cases/${created['id']}/documents', f.path!, f.name);
        }
      }
      if (!mounted) return;
      setState(() => _created = Map<String, dynamic>.from(created));
    } catch (e) {
      if (!mounted) return;
      setState(() => _err = e is ApiException ? e.localized(widget.lang) : e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _buildStepHeader() {
    final labels = isAr
        ? ['الطبيب والتخصص', 'الأعراض والسبب', 'المرفقات', 'المراجعة']
        : ['Doctor & Specialty', 'Symptoms & Reason', 'Upload Files', 'Review'];

    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Row(
        children: List.generate(labels.length, (i) {
          final stepNum = i + 1;
          final active = _step == stepNum;
          final done = _step > stepNum;
          return Expanded(
            child: InkWell(
              onTap: stepNum < _step ? () => setState(() { _step = stepNum; _err = ''; }) : null,
              borderRadius: BorderRadius.circular(8),
              child: Column(
                children: [
                  Container(
                    width: 28,
                    height: 28,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: active || done ? const Color(0xFF037B7E) : Colors.grey.shade300,
                    ),
                    child: done
                        ? const Icon(Icons.check, size: 16, color: Colors.white)
                        : Text(
                            '$stepNum',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.bold,
                              color: active ? Colors.white : Colors.black54,
                            ),
                          ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    labels[i],
                    textAlign: TextAlign.center,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 10,
                      fontWeight: active ? FontWeight.bold : FontWeight.normal,
                      color: active ? const Color(0xFF037B7E) : Colors.black54,
                    ),
                  ),
                ],
              ),
            ),
          );
        }),
      ),
    );
  }

  Widget _buildStep1() {
    final docs = _filteredDoctors;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (isWalkIn) ...[
          DropdownButtonFormField<String>(
            initialValue: _hospitalId,
            decoration: InputDecoration(
              labelText: isAr ? 'المستشفى / العيادة *' : 'Hospital / Clinic *',
              border: const OutlineInputBorder(),
            ),
            items: _hospitals.map((h) {
              final id = (h['id'] ?? '').toString();
              final nameEn = (h['name'] ?? '').toString();
              final nameAr = (h['name_ar'] ?? '').toString();
              return DropdownMenuItem(value: id, child: Text(isAr && nameAr.isNotEmpty ? nameAr : nameEn));
            }).toList(),
            onChanged: (v) {
              if (v != null && v.isNotEmpty) _loadHospitalOptions(v);
            },
          ),
          const SizedBox(height: 14),
          if (_walkinLoading) const Center(child: Padding(padding: EdgeInsets.all(12), child: CircularProgressIndicator())),
        ],
        if (!isGmo && !isWalkIn) ...[
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: const Color(0xFF037B7E).withValues(alpha: 0.08),
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: const Color(0xFF037B7E).withValues(alpha: 0.25)),
            ),
            child: Row(
              children: [
                const Icon(Icons.videocam_outlined, color: Color(0xFF037B7E)),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    widget.parentCaseId != null
                        ? (isAr ? 'استشارة متابعة عبر الإنترنت' : 'Online Follow-Up Consultation')
                        : (isAr ? 'استشارة طبية عبر الإنترنت (فيديو)' : 'Online Video Consultation'),
                    style: const TextStyle(fontWeight: FontWeight.w600, color: Color(0xFF062B62)),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
        ],
        DropdownButtonFormField<String>(
          initialValue: _specialty,
          decoration: InputDecoration(
            labelText: isAr ? 'التخصص الطبي (اختياري)' : 'Specialty (Optional)',
            border: const OutlineInputBorder(),
          ),
          items: [
            DropdownMenuItem<String>(
              value: null,
              child: Text(isAr ? 'جميع التخصصات' : 'All Specialties'),
            ),
            ..._specialties.map((s) {
              final nameEn = (s['name_en'] ?? '').toString();
              final nameAr = (s['name_ar'] ?? '').toString();
              return DropdownMenuItem(value: nameEn, child: Text(isAr && nameAr.isNotEmpty ? nameAr : nameEn));
            }),
          ],
          onChanged: (v) {
            setState(() {
              _specialty = v;
              if (_doctorId != null && !_filteredDoctors.any((d) => d['id']?.toString() == _doctorId)) {
                _doctorId = null;
              }
            });
            if (isWalkIn) _loadHospitalSlots();
          },
        ),
        const SizedBox(height: 16),
        if (isWalkIn && _hospitalId != null && !_walkinLoading) ...[
          Text(
            isAr ? 'اختر الموعد المتاح *' : 'Select Available Slot *',
            style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 6),
          if (_walkinSlots.isNotEmpty)
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: _walkinSlots.map((s) {
                final sid = (s['id'] ?? '').toString();
                final label = '${s['slot_date'] ?? ''} ${s['start_time'] ?? ''}'.trim();
                final sel = _slotId == sid;
                return ChoiceChip(
                  label: Text(label, textDirection: TextDirection.ltr),
                  selected: sel,
                  onSelected: (_) => setState(() => _slotId = sel ? null : sid),
                );
              }).toList(),
            )
          else
            OutlinedButton.icon(
              onPressed: () async {
                final now = DateTime.now();
                final init = _walkinDateTime ?? now.add(const Duration(days: 1));
                final date = await showDatePicker(context: context, initialDate: init, firstDate: now, lastDate: now.add(const Duration(days: 90)));
                if (date == null || !mounted) return;
                final time = await showTimePicker(context: context, initialTime: TimeOfDay.fromDateTime(init));
                if (time == null || !mounted) return;
                setState(() => _walkinDateTime = DateTime(date.year, date.month, date.day, time.hour, time.minute));
              },
              icon: const Icon(Icons.calendar_today_outlined, size: 18),
              label: Text(
                _walkinDateTime == null
                    ? (isAr ? 'اختر التاريخ والوقت المفضلين *' : 'Choose Preferred Date & Time *')
                    : _fmtDateTime(_walkinDateTime!),
                textDirection: TextDirection.ltr,
              ),
            ),
          const SizedBox(height: 16),
        ],
        if (!isGmo && !isWalkIn) ...[
          Text(
            isAr ? 'الموعد المفضل (اختياري)' : 'Preferred Date & Time (Optional)',
            style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: _pickPreferredDateTime,
                  icon: const Icon(Icons.calendar_today_outlined, size: 18),
                  label: Text(
                    _preferredDateTime == null
                        ? (isAr ? 'اختر التاريخ والوقت' : 'Select Date & Time')
                        : _fmtDateTime(_preferredDateTime!),
                    textDirection: TextDirection.ltr,
                  ),
                ),
              ),
              if (_preferredDateTime != null)
                IconButton(
                  onPressed: () => setState(() => _preferredDateTime = null),
                  icon: const Icon(Icons.close, size: 20),
                  tooltip: isAr ? 'مسح' : 'Clear',
                ),
            ],
          ),
          const SizedBox(height: 16),
        ],
        Text(
          isGmo
              ? (isAr ? 'اختر استشارياً دولياً (اختياري)' : 'Select International Specialist (Optional)')
              : (isAr ? 'اختر الطبيب (اختياري)' : 'Select Doctor (Optional)'),
          style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: Color(0xFF062B62)),
        ),
        const SizedBox(height: 8),
        if (docs.isEmpty)
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: Colors.grey.shade100,
              borderRadius: BorderRadius.circular(10),
            ),
            child: Text(
              isAr ? 'سيقوم فريقنا الطبي بتعيين أفضل مختص مناسب لحالتك.' : 'Our medical team will assign the best available specialist for your case.',
              style: const TextStyle(color: Colors.black54, fontSize: 13),
            ),
          )
        else
          ...docs.map((doc) {
            final id = doc['id']?.toString() ?? '';
            final name = (doc['full_name'] ?? doc['name'] ?? 'Doctor').toString();
            final spec = (doc['specialty'] ?? '').toString();
            final country = (doc['country'] ?? doc['hospital_name'] ?? '').toString();
            final selected = _doctorId == id && id.isNotEmpty;
            return Card(
              margin: const EdgeInsets.only(bottom: 10),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
                side: BorderSide(
                  color: selected ? const Color(0xFF037B7E) : Colors.grey.shade300,
                  width: selected ? 2 : 1,
                ),
              ),
              child: InkWell(
                borderRadius: BorderRadius.circular(12),
                onTap: () {
                  setState(() => _doctorId = selected ? null : id);
                  if (isWalkIn) _loadHospitalSlots();
                },
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Row(
                    children: [
                      CircleAvatar(
                        radius: 22,
                        backgroundColor: selected ? const Color(0xFF037B7E) : const Color(0xFFE6F4F4),
                        child: Text(
                          _doctorInitials(name),
                          style: TextStyle(
                            fontWeight: FontWeight.bold,
                            color: selected ? Colors.white : const Color(0xFF037B7E),
                          ),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                            if (spec.isNotEmpty)
                              Text(spec, style: const TextStyle(fontSize: 12, color: Color(0xFF037B7E))),
                            if (country.isNotEmpty)
                              Text(country, style: const TextStyle(fontSize: 11, color: Colors.black54)),
                          ],
                        ),
                      ),
                      Icon(
                        selected ? Icons.check_circle : Icons.radio_button_unchecked,
                        color: selected ? const Color(0xFF037B7E) : Colors.grey,
                      ),
                    ],
                  ),
                ),
              ),
            );
          }),
      ],
    );
  }

  Widget _buildStep2() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (isGmo) ...[
          DropdownButtonFormField<String>(
            initialValue: _purpose,
            decoration: InputDecoration(
              labelText: isAr ? 'الغرض من الرأي الطبي *' : 'Purpose of Opinion *',
              border: const OutlineInputBorder(),
            ),
            items: _purposes
                .map((p) => DropdownMenuItem(value: p['value'], child: Text(isAr ? p['ar']! : p['en']!)))
                .toList(),
            onChanged: (v) => setState(() => _purpose = v),
          ),
          const SizedBox(height: 12),
        ],
        TextField(
          controller: _reasonCtrl,
          maxLines: 3,
          decoration: InputDecoration(
            labelText: isAr ? 'سبب الطلب / الشكوى *' : 'Reason / Chief Complaint *',
            border: const OutlineInputBorder(),
          ),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _symptomsCtrl,
          decoration: InputDecoration(labelText: isAr ? 'الأعراض' : 'Symptoms', border: const OutlineInputBorder()),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _medsCtrl,
          decoration: InputDecoration(labelText: isAr ? 'الأدوية الحالية' : 'Current Medications', border: const OutlineInputBorder()),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _allergiesCtrl,
          decoration: InputDecoration(labelText: isAr ? 'الحساسية' : 'Allergies', border: const OutlineInputBorder()),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _diagCtrl,
          decoration: InputDecoration(labelText: isAr ? 'التشخيص الحالي' : 'Current Diagnosis', border: const OutlineInputBorder()),
        ),
      ],
    );
  }

  Widget _buildStep3() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          isAr ? 'أرفق التقارير الطبية أو التحاليل أو الأشعة (اختياري)' : 'Attach medical reports, lab results, or scans (Optional)',
          style: const TextStyle(fontSize: 13, color: Colors.black54),
        ),
        const SizedBox(height: 12),
        OutlinedButton.icon(
          onPressed: _pickFiles,
          icon: const Icon(Icons.upload_file),
          label: Text('${isAr ? 'إرفاق تقارير طبية' : 'Attach Medical Reports'} (${_files.length})'),
        ),
        const SizedBox(height: 12),
        if (_files.isEmpty)
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(color: Colors.grey.shade100, borderRadius: BorderRadius.circular(10)),
            child: Text(
              isAr ? 'لم يتم إرفاق أي ملفات بعد.' : 'No files attached yet.',
              textAlign: TextAlign.center,
              style: const TextStyle(color: Colors.black54),
            ),
          )
        else
          ...List.generate(_files.length, (i) {
            final f = _files[i];
            return Card(
              child: ListTile(
                leading: const Icon(Icons.description_outlined, color: Color(0xFF037B7E)),
                title: Text(f.name, maxLines: 1, overflow: TextOverflow.ellipsis),
                trailing: IconButton(
                  icon: const Icon(Icons.close, color: Colors.red),
                  onPressed: () => setState(() => _files.removeAt(i)),
                ),
              ),
            );
          }),
      ],
    );
  }

  Widget _buildStep4() {
    final doc = _selectedDoctor;
    final docName = doc != null ? (doc['full_name'] ?? doc['name'] ?? '').toString() : '';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  isAr ? 'ملخص الطلب' : 'Request Summary',
                  style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: Color(0xFF062B62)),
                ),
                const Divider(),
                _summaryRow(isAr ? 'التخصص' : 'Specialty', _specialty ?? (isAr ? 'غير محدد' : 'Any')),
                if (docName.isNotEmpty) _summaryRow(isAr ? 'الطبيب المختار' : 'Selected Doctor', docName),
                if (!isGmo && _preferredDateTime != null)
                  _summaryRow(isAr ? 'الموعد المفضل' : 'Preferred Time', _fmtDateTime(_preferredDateTime!)),
                if (isGmo && _purpose != null) _summaryRow(isAr ? 'الغرض' : 'Purpose', _purposeLabel(_purpose!)),
                _summaryRow(isAr ? 'السبب' : 'Reason', _reasonCtrl.text.trim()),
                if (_symptomsCtrl.text.trim().isNotEmpty) _summaryRow(isAr ? 'الأعراض' : 'Symptoms', _symptomsCtrl.text.trim()),
                _summaryRow(isAr ? 'المرفقات' : 'Attachments', '${_files.length}'),
              ],
            ),
          ),
        ),
        const SizedBox(height: 10),
        if (isGmo)
          CheckboxListTile(
            value: _consent,
            onChanged: (v) => setState(() => _consent = v == true),
            title: Text(isAr ? 'أوافق على مشاركة السجلات الطبية للمراجعة' : 'I consent to sharing my medical records for specialist review'),
          ),
        CheckboxListTile(
          value: _emergency,
          onChanged: (v) => setState(() => _emergency = v == true),
          title: Text(
            isAr ? 'أعاني من حالة طبية طارئة حادة (اتصل بـ 997)' : 'I am experiencing an acute medical emergency (Call 997)',
            style: TextStyle(color: Colors.red.shade700),
          ),
        ),
      ],
    );
  }

  Widget _summaryRow(String label, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(width: 110, child: Text('$label:', style: const TextStyle(fontWeight: FontWeight.w600, color: Colors.black54, fontSize: 13))),
          Expanded(child: Text(value, style: const TextStyle(fontSize: 13))),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final title = isGmo
        ? (isAr ? 'طلب رأي طبي ثانٍ' : 'Medical Opinion (Second Opinion)')
        : isWalkIn
            ? (isAr ? 'حجز استشارة حضورية' : 'Book Walk-in Consultation')
            : (isAr ? 'حجز استشارة عبر الإنترنت' : 'Book Online Consultation');

    if (_created != null) {
      final createdId = (_created!['id'] ?? '').toString();
      final checkinCode = (_created!['checkin_code'] ?? '').toString();
      return Scaffold(
        appBar: AppBar(title: Text(title)),
        body: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Icon(Icons.check_circle, color: Colors.green, size: 64),
              const SizedBox(height: 16),
              Text(
                isAr ? 'تم استلام طلبك بنجاح!' : 'Case Submitted Successfully!',
                textAlign: TextAlign.center,
                style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold),
              ),
              const SizedBox(height: 8),
              Text(
                '${isAr ? 'رقم الحالة:' : 'Case ID:'} ${_created!['case_number']}',
                textAlign: TextAlign.center,
                style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: Color(0xFF037B7E)),
              ),
              if (checkinCode.isNotEmpty) ...[
                const SizedBox(height: 8),
                Text(
                  '${isAr ? 'رمز تسجيل الحضور:' : 'Check-in Code:'} $checkinCode',
                  textAlign: TextAlign.center,
                  style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: Color(0xFF062B62)),
                ),
              ],
              const SizedBox(height: 24),
              if (createdId.isNotEmpty && !isWalkIn)
                FilledButton.icon(
                  onPressed: () {
                    Navigator.pushReplacement(
                      context,
                      MaterialPageRoute(builder: (_) => CaseDetailScreen(lang: widget.lang, caseId: createdId)),
                    );
                  },
                  icon: const Icon(Icons.track_changes),
                  label: Text(isAr ? 'متابعة حالة الطلب' : 'View Case / Track Status'),
                ),
              const SizedBox(height: 10),
              OutlinedButton(
                onPressed: () => Navigator.pop(context, true),
                child: Text(isAr ? 'العودة للرئيسية' : 'Back to Home'),
              ),
            ],
          ),
        ),
      );
    }

    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : Column(
              children: [
                Expanded(
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        _buildStepHeader(),
                        if (_err.isNotEmpty)
                          Container(
                            padding: const EdgeInsets.all(12),
                            margin: const EdgeInsets.only(bottom: 12),
                            decoration: BoxDecoration(color: Colors.red.shade50, borderRadius: BorderRadius.circular(10)),
                            child: Text(_err, style: TextStyle(color: Colors.red.shade800)),
                          ),
                        if (_step == 1) _buildStep1(),
                        if (_step == 2) _buildStep2(),
                        if (_step == 3) _buildStep3(),
                        if (_step == 4) _buildStep4(),
                      ],
                    ),
                  ),
                ),
                SafeArea(
                  top: false,
                  child: Container(
                    padding: const EdgeInsets.fromLTRB(16, 10, 16, 14),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      border: Border(top: BorderSide(color: Colors.grey.shade200)),
                    ),
                    child: Row(
                      children: [
                        if (_step > 1)
                          Expanded(
                            child: OutlinedButton(
                              onPressed: _busy ? null : _prevStep,
                              child: Text(isAr ? 'السابق' : 'Back'),
                            ),
                          ),
                        if (_step > 1) const SizedBox(width: 12),
                        Expanded(
                          flex: 2,
                          child: _step < 4
                              ? FilledButton(
                                  onPressed: _nextStep,
                                  child: Text(isAr ? 'التالي' : 'Next'),
                                )
                              : FilledButton(
                                  onPressed: (_busy || _emergency) ? null : _submit,
                                  child: _busy
                                      ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                                      : Text(isAr ? 'إرسال الطلب' : 'Submit Request'),
                                ),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
    );
  }
}
