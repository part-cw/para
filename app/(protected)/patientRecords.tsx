import CaregiverVideosModal from '@/src/components/CaregiverVideosModal';
import PatientCard from '@/src/components/PatientCard';
import { useConfig } from '@/src/contexts/ConfigContext';
import { PatientData } from '@/src/contexts/PatientData';
import { useStorage } from '@/src/contexts/StorageContext';
import { RiskAssessment, RiskPrediction } from '@/src/models/types';
import { GlobalStyles as Styles } from '@/src/themes/styles';
import { AgeCalculator } from '@/src/utils/ageCalculator';
import { CaregiverVideo, getVideosForConditions } from '@/src/utils/careContentLoader';
import { formatName } from '@/src/utils/formatUtils';
import { normalizeBoolean } from '@/src/utils/normalizer';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, RefreshControl, Text, View } from "react-native";
import { ScrollView } from 'react-native-gesture-handler';
import { Button, SegmentedButtons, useTheme } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { sendToEchis } from '@/src/services/fhir/sendToEchis';
import { usePatientData } from '@/src/contexts/PatientDataContext';
import SearchableDropdown from '@/src/components/SearchableDropdown';

type FilterType = 'all' | 'active' | 'discharged';

export default function PatientRecords() {
  const { storage } = useStorage();
  const { config } = useConfig();
  const { colors } = useTheme()

  const [records, setRecords] = useState<PatientData[]>([])
  const [riskAssessments, setRiskAssessments] = useState<Map<string, RiskAssessment>>(new Map());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<FilterType>('all');
  const [filteredPatients, setFilteredPatients] = useState<PatientData[]>([]);
  const [videoModalVideos, setVideoModalVideos] = useState<CaregiverVideo[] | null>(null);
  const [selectedID, setSelectedID] = useState<string | null>(null);

  const { patientData } = usePatientData();

  // Reload records when screen comes into focus (worms on mount or if navigate back to this page)
  useFocusEffect(
    useCallback(() => {
      loadAllRecords();
    }, [])
  );

  useEffect(() => {
    filterRecords();
  }, [records, filter]);


  const loadAllRecords = async () => {
    try {
      setLoading(true)

      const records = await storage.getSubmittedPatients();
      setRecords(records);

      // Load risk assessments for all patients
      const assessments = new Map<string, RiskAssessment>();
      for (const patient of records) {
        if (patient.patientId) {
          try {
            const { assessment } = await storage.getRiskAssessment(patient.patientId);
            assessments.set(patient.patientId, assessment);
          } catch {
            console.warn(`Could not load risk assmessment for ${patient.patientId}`);
          }
        }
      }
      setRiskAssessments(assessments);

      console.log(`📋 Loaded ${records.length} patient records`);
    } catch (error) {
      console.error('Error loading records:', error);
      Alert.alert('Error', 'Failed to load records');
    } finally {
      setLoading(false);
    }
  }

  const onRefresh = async () => {
    setRefreshing(true);
    await loadAllRecords();
    setRefreshing(false);
  }

  const filterRecords = () => {
    let filtered = [...records];

    switch (filter) {
      case 'active':
        filtered = filtered.filter(p => !p.isDraftAdmission && !p.isDischarged && !p.isArchived);
        break;
      case 'discharged':
        filtered = filtered.filter(p => p.isDischarged);
        break;
      case 'all':
      default:
        // Show all non-draft and non-archived patients
        filtered = filtered.filter(p => !p.isDraftAdmission && !p.isArchived);
        break;
    }

    setFilteredPatients(filtered)
  }

  const handleEdit = async (id: string) => {
    router.push({
      pathname: '/editPatient',
      params: { patientId: id }
    })
  }

  // TODO add a discharge in progress flag?
  const handleDischarge = async (id: string) => {
    router.push({
      pathname: '/dischargeData',
      params: { patientId: id }
    })
  }

  // Fetch the patient's conditions on demand and open the caregiver videos modal.
  // Videos shown depend on the patient's conditions and age.
  const handleViewVideos = async (id: string, ageInMonths: number | null) => {
    try {
      const conditions = await storage.getCategorizedMedicalConditions(id);
      setVideoModalVideos(getVideosForConditions(conditions, ageInMonths));
    } catch (error) {
      console.error('Error loading caregiver videos:', error);
      Alert.alert('Error', 'Could not load caregiver videos.');
    }
  }

  // Re-open the discharge care plan
  const handleViewCarePlan = async (patient: PatientData) => {
    const id = patient.patientId as string;
    const discharge = riskAssessments.get(id)?.discharge;
    const conditions = await storage.getCategorizedMedicalConditions(id);
    router.push({
      pathname: '/carePlan',
      params: {
        patientId: id,
        patientName: formatName(patient.firstName, patient.surname, patient.otherName),
        riskCategory: discharge?.riskCategory ?? '',
        medicalConditions: JSON.stringify(conditions),
        ageInMonths: String(patient.ageInMonths ?? ''),
        dischargeDate: discharge?.calculatedAt ?? '',
      },
    });
  }

  // Send the patient's data to eCHIS as a FHIR-formatted bundle, then archive on success.
  const handleArchive = async (id: string) => {
    let archiveMessage = '';
    if (!patientData.isSentToEchis) {
      archiveMessage = 'This record has not been sent to eCHIS. Archiving the patient will resend the data.\n \nAre you sure you want to archive this record?';
    } else {
      archiveMessage = 'Are you sure you want to archive this record?';
    }

    Alert.alert(
      'Archive Record',
      archiveMessage,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Send & Archive', style: 'destructive', onPress: () => archivePatient(id) },
      ]
    );
  }

  const archivePatient = async (id: string) => {
    try {
      let archiveMessage = '';
      if (!patientData.isSentToEchis) {
        const { sent } = await sendToEchis(id, storage, config);
        // archive if patient data has been successfully sent to eCHIS (either at discharge or archive time).
        if (sent) {
          await storage.archivePatient(id);
          await loadAllRecords();
        }
        archiveMessage = sent ? 'Record archived and patient data sent to eCHIS.' : `Record cannot be archived. Error sending to eCHIS.`;
      } else { // patient data has already been sent to eCHIS, so just archive the record.
        await storage.archivePatient(id);
        await loadAllRecords();
        archiveMessage = 'Record archived.';
      }

      Alert.alert(
        'Archive Status',
         archiveMessage
      );
    } catch (error) {
      console.error('Error archiving patient:', error);
      Alert.alert('Error', 'Something went wrong while archiving patient.');
    }
  };

  // The active prediction: discharge if the patient has one, otherwise admission.
  const getActivePrediction = (patientId: string): RiskPrediction | null => {
    const assessment = riskAssessments.get(patientId);
    if (!assessment) return null;
    return assessment.discharge ?? assessment.admission ?? null;
  }

  // The active risk category, or 'none' if the patient has no risk assessment.
  const handleGetRiskCategory = (patientId: string): string => {
    return getActivePrediction(patientId)?.riskCategory ?? 'none';
  }

  // returns 'No Records' display and prompt user to add patient
  if (records.length === 0) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: 'white', justifyContent: 'flex-start', alignItems: 'center', paddingHorizontal: 30 }}>
        <Text style={{ fontSize: 24, marginBottom: 16, color: colors.primary, fontWeight: 'bold' }}>No Patient Records</Text>
        <Text style={{ fontSize: 16, textAlign: 'center', marginBottom: 20 }}>
          Completed records will appear here when you submit a new patient or complete a draft admission.
        </Text>
        <Button
          style={{ alignSelf: 'center', marginTop: 10 }}
          buttonColor={colors.primary}
          textColor={colors.onPrimary}
          icon='plus'
          mode="outlined"
          onPress={() => {
            router.push('/(protected)/(admission-sidenav)/patientInformation')
          }}
        >
          Add Patient
        </Button>
        <Button
          style={{ alignSelf: 'center', marginTop: 10 }}
          buttonColor={colors.primary}
          textColor={colors.onPrimary}
          icon='folder'
          mode="outlined"
          onPress={() => {
            router.push('/drafts')
          }}
        >
          Resume Draft
        </Button>
      </SafeAreaView>
    );
  }

  // retrurns a loading screen with spinner
  if (loading) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: 'white', justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={{ marginTop: 16 }}>Loading records...</Text>
      </SafeAreaView>
    );
  }

  const getName = (p: PatientData) => formatName(p.firstName, p.surname, p.otherName);
  const selectedPatient = filteredPatients.find(p => p.patientId === selectedID);
  const visiblePatients = selectedPatient ? [selectedPatient] : filteredPatients;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView
        contentContainerStyle={{ paddingTop: 0, paddingHorizontal: 0, paddingBottom: 20 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {/* Header */}
        <View style={[Styles.pageHeaderContainer]}>
          <Text style={[Styles.pageHeaderTitle]}>
            Patient Records
          </Text>
        </View>

        {/* Filter Buttons */}
        <View style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
          <SegmentedButtons
            value={filter}
            onValueChange={setFilter}
            buttons={[
              {
                value: 'all', label: 'All',
                style: { backgroundColor: filter === 'all' ? colors.primaryContainer : 'white' },
              },
              {
                value: 'active', label: 'Active',
                style: { backgroundColor: filter === 'active' ? colors.primaryContainer : 'white' },
              },
              {
                value: 'discharged', label: 'Discharged',
                style: { backgroundColor: filter === 'discharged' ? colors.primaryContainer : 'white' },
              },
            ]}
            style={{ elevation: 1 }}

          />
        </View>

        <View style={{ paddingHorizontal: 16, marginTop: 8 }}>
          <SearchableDropdown
            data={filteredPatients.map(p => ({
              key: p.patientId as string,
              value: getName(p),
            }))}
            label="Search for patient"
            placeholder="Search for patient"
            value={selectedPatient ? getName(selectedPatient) : ''}
            onSelect={item => setSelectedID(item.key || null)}
            allowAddNew={false}
          />
        </View>

        {visiblePatients.map((p) => {
          const name = formatName(p.firstName, p.surname, p.otherName);
          const age = AgeCalculator.formatAge(p.ageInMonths as number);
          const ageDisplay = age && age.trim() ? `${age} old` : undefined;
          const risk = handleGetRiskCategory(p.patientId as string);
          const activePred = getActivePrediction(p.patientId as string);

          // deceased patients are a subcategory of discharged
          const status =
            p.isDischarged
              ? (p.dischargeStatus?.toLowerCase() === 'deceased' ? 'deceased' : 'discharged')
              : 'active';

          return (
            <PatientCard
              key={p.patientId as string}
              id={p.patientId as string}
              name={name}
              age={ageDisplay}
              status={status}
              isDischarged={normalizeBoolean(p.isDischarged as boolean)}
              isDraft={normalizeBoolean(p.isDraftAdmission as boolean)}
              riskCategory={risk}
              isElevated={!!activePred?.isManuallyElevated}
              originalRiskCategory={activePred?.originalRiskCategory}
              onEdit={() => handleEdit(p.patientId as string)}
              onArchive={() => handleArchive(p.patientId as string)}
              onDischarge={() => handleDischarge(p.patientId as string)}
              onViewVideos={() => handleViewVideos(p.patientId as string, p.ageInMonths ?? null)}
              onViewCarePlan={() => handleViewCarePlan(p)}
            />
          )
        })}

      </ScrollView>

      <CaregiverVideosModal
        visible={videoModalVideos !== null}
        videos={videoModalVideos ?? []}
        onRequestClose={() => setVideoModalVideos(null)}
      />
    </SafeAreaView>
  );
}