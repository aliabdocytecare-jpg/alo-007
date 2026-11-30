import 'package:flutter/material.dart';
import '../l10n/strings.dart';
import '../services/api_client.dart';
import '../widgets/case_stepper.dart';
import 'book_screen.dart';
import 'case_detail_screen.dart';
import 'cases_screen.dart';
import 'login_screen.dart';
import 'profile_screen.dart';

class _ServiceCardDef {
  final String id;
  final String titleKey;
  final String descKey;
  final IconData icon;
  final Color iconBg;
  final Color iconColor;
  final bool active;
  final String? serviceType;
  final bool isNurseEnquiry;

  const _ServiceCardDef({
    required this.id,
    required this.titleKey,
    required this.descKey,
    required this.icon,
    required this.iconBg,
    required this.iconColor,
    required this.active,
    this.serviceType,
    this.isNurseEnquiry = false,
  });
}

const _cards = [
  _ServiceCardDef(
    id: 'online-consultation',
    titleKey: 'onlineConsultation',
    descKey: 'onlineConsultationDesc',
    icon: Icons.medical_services_outlined,
    iconBg: Color(0xFFE6F4F1),
    iconColor: Color(0xFF0F766E),
    active: true,
    serviceType: 'CONSULTATION',
  ),
  _ServiceCardDef(
    id: 'medical-opinions',
    titleKey: 'medicalOpinions',
    descKey: 'medicalOpinionsDesc',
    icon: Icons.description_outlined,
    iconBg: Color(0xFFE8EFFC),
    iconColor: Color(0xFF2563EB),
    active: true,
    serviceType: 'GMO',
  ),
  _ServiceCardDef(
    id: 'tests-diagnostics',
    titleKey: 'testsDiagnostics',
    descKey: 'testsDiagnosticsDesc',
    icon: Icons.science_outlined,
    iconBg: Color(0xFFFDF2E9),
    iconColor: Color(0xFFC2410C),
    active: false,
  ),
  _ServiceCardDef(
    id: 'home-tests',
    titleKey: 'homeTests',
    descKey: 'homeTestsDesc',
    icon: Icons.home_outlined,
    iconBg: Color(0xFFEDF7E8),
    iconColor: Color(0xFF15803D),
    active: false,
  ),
  _ServiceCardDef(
    id: 'therapy-rehab',
    titleKey: 'therapyRehab',
    descKey: 'therapyRehabDesc',
    icon: Icons.monitor_heart_outlined,
    iconBg: Color(0xFFF3E8FF),
    iconColor: Color(0xFF7E22CE),
    active: false,
  ),
  _ServiceCardDef(
    id: 'talk-to-nurse',
    titleKey: 'talkToNurse',
    descKey: 'talkToNurseDesc',
    icon: Icons.call_outlined,
    iconBg: Color(0xFFFCE7F3),
    iconColor: Color(0xFFBE185D),
    active: true,
    isNurseEnquiry: true,
  ),
  _ServiceCardDef(
    id: 'skin-dermatology',
    titleKey: 'skinDerm',
    descKey: 'skinDermDesc',
    icon: Icons.water_drop_outlined,
    iconBg: Color(0xFFFEF9C3),
    iconColor: Color(0xFFA16207),
    active: false,
  ),
  _ServiceCardDef(
    id: 'dental-care',
    titleKey: 'dentalCare',
    descKey: 'dentalCareDesc',
    icon: Icons.health_and_safety_outlined,
    iconBg: Color(0xFFE0F2FE),
    iconColor: Color(0xFF0369A1),
    active: false,
  ),
];

class HomeScreen extends StatefulWidget {
  final String lang;
  final Map<String, dynamic>? profile;
  final VoidCallback onToggleLang;
  final Future<void> Function() onRefreshSession;

  const HomeScreen({
    super.key,
    required this.lang,
    required this.profile,
    required this.onToggleLang,
    required this.onRefreshSession,
  });

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  String _search = '';
  List<dynamic> _cases = [];

  bool get isAr => widget.lang == 'ar';
  bool get isLoggedIn => widget.profile != null;

  @override
  void initState() {
    super.initState();
    _loadCases();
  }

  @override
  void didUpdateWidget(covariant HomeScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.profile != widget.profile) _loadCases();
  }

  Future<void> _loadCases() async {
    if (!isLoggedIn) {
      if (mounted) setState(() => _cases = []);
      return;
    }
    try {
      final res = await ApiClient.get('/cases');
      if (mounted) setState(() => _cases = (res as List?) ?? []);
    } catch (_) {}
  }

  Future<bool> _ensureLogin() async {
    if (isLoggedIn) return true;
    final ok = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (_) => LoginScreen(lang: widget.lang, onAuthenticated: widget.onRefreshSession)),
    );
    return ok == true;
  }

  Future<void> _openCard(_ServiceCardDef card) async {
    if (!card.active) return;
    if (card.isNurseEnquiry) {
      await _showNurseEnquiryDialog();
      return;
    }
    if (!await _ensureLogin()) return;
    if (!mounted) return;
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => BookScreen(lang: widget.lang, serviceType: card.serviceType!)),
    );
    _loadCases();
  }

  Future<void> _showNurseEnquiryDialog() async {
    final nameCtrl = TextEditingController(text: (widget.profile?['full_name'] ?? '').toString());
    final phoneCtrl = TextEditingController(text: (widget.profile?['phone'] ?? '').toString());
    final qCtrl = TextEditingController();
    String err = '';
    String? caseNum;
    bool busy = false;

    await showDialog(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => AlertDialog(
          title: Text(L10n.t(widget.lang, 'talkToNurse')),
          content: SingleChildScrollView(
            child: caseNum != null
                ? Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(Icons.check_circle, color: Colors.green, size: 48),
                      const SizedBox(height: 10),
                      Text(isAr ? 'تم إرسال استفسارك للممرضة!' : 'Enquiry submitted to ALO Nurse!', style: const TextStyle(fontWeight: FontWeight.bold)),
                      const SizedBox(height: 6),
                      Text('${isAr ? 'رقم الحالة:' : 'Case ID:'} $caseNum', style: const TextStyle(color: Color(0xFF0D3B3E), fontWeight: FontWeight.bold)),
                    ],
                  )
                : Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (err.isNotEmpty)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 8),
                          child: Text(err, style: const TextStyle(color: Colors.red, fontSize: 12)),
                        ),
                      TextField(controller: nameCtrl, decoration: InputDecoration(labelText: isAr ? 'اسم المريض *' : 'Patient Name *')),
                      const SizedBox(height: 8),
                      TextField(controller: phoneCtrl, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'Mobile (+966... / +91...) *')),
                      const SizedBox(height: 8),
                      TextField(controller: qCtrl, maxLines: 3, decoration: InputDecoration(labelText: isAr ? 'سؤالك للممرضة *' : 'Your Question *')),
                    ],
                  ),
          ),
          actions: [
            if (caseNum != null)
              FilledButton(onPressed: () => Navigator.pop(ctx), child: Text(isAr ? 'إغلاق' : 'Done'))
            else ...[
              TextButton(onPressed: () => Navigator.pop(ctx), child: Text(L10n.t(widget.lang, 'cancel'))),
              FilledButton(
                onPressed: busy
                    ? null
                    : () async {
                        setModalState(() { busy = true; err = ''; });
                        try {
                          final res = await ApiClient.post('/public/nurse-enquiry', {
                            'full_name': nameCtrl.text.trim(),
                            'phone': phoneCtrl.text.trim(),
                            'question': qCtrl.text.trim(),
                          });
                          setModalState(() { caseNum = res['case_number']?.toString(); busy = false; });
                        } catch (e) {
                          setModalState(() { err = e.toString(); busy = false; });
                        }
                      },
                child: busy
                    ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                    : Text(L10n.t(widget.lang, 'submit')),
              ),
            ],
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final activeCase = _cases.where((c) => c['status'] != 'COMPLETED' && c['status'] != 'CANCELLED').firstOrNull;
    final q = _search.trim().toLowerCase();
    final visibleCards = _cards.where((c) {
      if (q.isEmpty) return true;
      return L10n.t(widget.lang, c.titleKey).toLowerCase().contains(q) ||
          L10n.t(widget.lang, c.descKey).toLowerCase().contains(q);
    }).toList();

    return Scaffold(
      backgroundColor: const Color(0xFFF5F7F6),
      body: Column(
        children: [
          Container(
            width: double.infinity,
            padding: EdgeInsets.only(top: MediaQuery.of(context).padding.top + 14, left: 20, right: 20, bottom: 22),
            decoration: const BoxDecoration(
              color: Color(0xFF0D3B3E),
              borderRadius: BorderRadius.only(bottomLeft: Radius.circular(26), bottomRight: Radius.circular(26)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Container(
                      width: 30,
                      height: 30,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(color: const Color(0xFFEAB308), borderRadius: BorderRadius.circular(8)),
                      child: const Text('A', style: TextStyle(color: Color(0xFF0D3B3E), fontWeight: FontWeight.w800)),
                    ),
                    const SizedBox(width: 8),
                    Text(L10n.t(widget.lang, 'appTitle'), style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold, letterSpacing: 1.2)),
                    const Spacer(),
                    TextButton(
                      onPressed: widget.onToggleLang,
                      child: Text(isAr ? 'EN' : 'العربية', style: const TextStyle(color: Colors.white)),
                    ),
                    if (!isLoggedIn)
                      FilledButton(
                        style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: const Color(0xFF0D3B3E)),
                        onPressed: _ensureLogin,
                        child: Text(L10n.t(widget.lang, 'signIn')),
                      ),
                  ],
                ),
                const SizedBox(height: 14),
                Text(
                  isLoggedIn
                      ? '${L10n.t(widget.lang, 'welcome')}, ${widget.profile!['full_name'] ?? ''}'
                      : L10n.t(widget.lang, 'heroTitle'),
                  style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 4),
                Text(L10n.t(widget.lang, 'heroSubtitle'), style: TextStyle(color: Colors.white.withValues(alpha: 0.8))),
                const SizedBox(height: 14),
                TextField(
                  onChanged: (v) => setState(() => _search = v),
                  decoration: InputDecoration(
                    hintText: L10n.t(widget.lang, 'searchHint'),
                    prefixIcon: const Icon(Icons.search),
                    filled: true,
                    fillColor: Colors.white,
                    contentPadding: const EdgeInsets.symmetric(vertical: 10),
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide.none),
                  ),
                ),
              ],
            ),
          ),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.all(16),
              children: [
                if (activeCase != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 14),
                    child: InkWell(
                      onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => CaseDetailScreen(lang: widget.lang, caseId: activeCase['id'].toString()))),
                      borderRadius: BorderRadius.circular(14),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Padding(
                            padding: const EdgeInsets.only(bottom: 6),
                            child: Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Text('${activeCase['case_number']}', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15, color: Color(0xFF0D3B3E))),
                                Text(isAr ? 'عرض التفاصيل ←' : 'View Details →', style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12.5, color: Color(0xFF0F766E))),
                              ],
                            ),
                          ),
                          CaseStepper(
                            workflow: activeCase['workflow'] is Map ? Map<String, dynamic>.from(activeCase['workflow']) : null,
                            status: (activeCase['status'] ?? '').toString(),
                            lang: widget.lang,
                            compact: true,
                          ),
                        ],
                      ),
                    ),
                  ),
                GridView.builder(
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  itemCount: visibleCards.length,
                  gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: 2,
                    crossAxisSpacing: 12,
                    mainAxisSpacing: 12,
                    childAspectRatio: 1.05,
                  ),
                  itemBuilder: (_, idx) {
                    final card = visibleCards[idx];
                    return Opacity(
                      opacity: card.active ? 1.0 : 0.62,
                      child: InkWell(
                        onTap: card.active ? () => _openCard(card) : null,
                        borderRadius: BorderRadius.circular(16),
                        child: Container(
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(
                            color: card.active ? Colors.white : const Color(0xFFF9FAFB),
                            borderRadius: BorderRadius.circular(16),
                            border: Border.all(color: const Color(0xFFE5E7EB)),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                children: [
                                  Container(
                                    width: 38,
                                    height: 38,
                                    decoration: BoxDecoration(color: card.iconBg, borderRadius: BorderRadius.circular(10)),
                                    child: Icon(card.icon, color: card.iconColor, size: 20),
                                  ),
                                  if (!card.active)
                                    Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                                      decoration: BoxDecoration(color: const Color(0xFFE5E7EB), borderRadius: BorderRadius.circular(99)),
                                      child: Text(L10n.t(widget.lang, 'comingSoon'), style: const TextStyle(fontSize: 10, fontWeight: FontWeight.w600, color: Color(0xFF4B5563))),
                                    ),
                                ],
                              ),
                              const Spacer(),
                              Text(L10n.t(widget.lang, card.titleKey), style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13.5)),
                              const SizedBox(height: 3),
                              Text(L10n.t(widget.lang, card.descKey), maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11.5, color: Color(0xFF64748B))),
                            ],
                          ),
                        ),
                      ),
                    );
                  },
                ),
              ],
            ),
          ),
        ],
      ),
      bottomNavigationBar: BottomNavigationBar(
        currentIndex: 0,
        type: BottomNavigationBarType.fixed,
        selectedItemColor: const Color(0xFF0D3B3E),
        onTap: (idx) async {
          if (idx == 0) return;
          final nav = Navigator.of(context);
          if (!await _ensureLogin()) return;
          if (!mounted) return;
          if (idx == 1) {
            await nav.push(MaterialPageRoute(builder: (_) => CasesScreen(lang: widget.lang, mode: 'upcoming')));
          } else if (idx == 2) {
            await nav.push(MaterialPageRoute(builder: (_) => CasesScreen(lang: widget.lang, mode: 'completed')));
          } else if (idx == 3 && widget.profile != null) {
            await nav.push(
              MaterialPageRoute(
                builder: (_) => ProfileScreen(
                  lang: widget.lang,
                  profile: widget.profile!,
                  onToggleLang: widget.onToggleLang,
                  onLogout: widget.onRefreshSession,
                ),
              ),
            );
          }
          _loadCases();
        },
        items: [
          BottomNavigationBarItem(icon: const Icon(Icons.home_outlined), label: L10n.t(widget.lang, 'home')),
          BottomNavigationBarItem(icon: const Icon(Icons.calendar_today_outlined), label: L10n.t(widget.lang, 'appointments')),
          BottomNavigationBarItem(icon: const Icon(Icons.assignment_outlined), label: L10n.t(widget.lang, 'myHealth')),
          BottomNavigationBarItem(icon: const Icon(Icons.person_outline), label: L10n.t(widget.lang, 'profile')),
        ],
      ),
    );
  }
}
