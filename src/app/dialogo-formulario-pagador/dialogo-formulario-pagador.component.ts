import { Component, OnInit, Inject, OnDestroy, ChangeDetectorRef, AfterViewInit } from '@angular/core';
import { TranslateService, TranslateModule } from '@ngx-translate/core';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatSelectChange } from '@angular/material/select';
import { MatSelectModule } from '@angular/material/select';
import { MatDialogModule } from '@angular/material/dialog';
import { MatCardModule } from '@angular/material/card';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Validators, FormGroup, FormBuilder, AbstractControl, ValidatorFn, ValidationErrors, ReactiveFormsModule } from '@angular/forms';
import { firstValueFrom, Subscription } from 'rxjs';
import { finalize } from 'rxjs/operators';
import { HttpErrorResponse } from '@angular/common/http';
import { CommonModule } from '@angular/common';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { PopUpManager } from '../services/popUpManager.service';

import { DatosPagador } from '../models/datos-pagador.model';
import { AgoraService } from '../services/agora.service';
import { facturacionElectronicaMidService } from '../services/facturacionElectronicaMid.service';
import Swal from 'sweetalert2';


@Component({
  selector: 'app-dialogo-formulario-pagador',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    TranslateModule,
    MatDialogModule,
    MatCardModule,
    MatDividerModule,
    MatIconModule,
    MatButtonModule,
    MatTooltipModule,
    MatSelectModule,
    MatFormFieldModule,
    MatInputModule,
    MatCheckboxModule
  ],
  templateUrl: './dialogo-formulario-pagador.component.html',
  styleUrl: './dialogo-formulario-pagador.component.scss'
})
export class DialogoFormularioPagadorComponent implements OnInit, OnDestroy, AfterViewInit {

  /** Abreviaturas del catálogo DIAN que corresponden a tipos de vía (Tipo = 1) */
  private static readonly VIAS_DIAN: Set<string> = new Set([
    'AVIAL', 'AUT', 'AV', 'AC', 'AK', 'BLV', 'CL', 'CLJ', 'CN', 'CR', 'CRT',
    'CIR', 'CRV', 'DG', 'KM', 'SD', 'SEC', 'TV', 'VRD'
  ]);

  revisionForm!: FormGroup;
  datosPagador!: DatosPagador;
  datosPagadorOriginal: DatosPagador | null = null;
  // Estado del componente
  loading: boolean = false;
  esJuridica: boolean = false;
  mostrarDigitoVerificacion: boolean = false;
  formularioModificado: boolean = false;
  deshabilitarBotonContinuar: boolean = true;
  direccionPreview: string = '';
  accion: string = '';
  recibo_generado: any;
  
  // Control de modo de edición de dirección
  mostrarCamposDireccion: boolean = true;
  editandoDireccion: boolean = false;
  
  // Datos para selección
  // dataSource: LocalDataSource;
  parametros_nomenclatura_dian: any[] = [];
  vias: any[] = [];
  interior: any[] = [];
  naturalezas = [
    { value: 'N', nombre: 'Natural' },
    { value: 'J', nombre: 'Jurídica' }
  ];

    // Gestión de suscripciones
  private suscripciones: Subscription[] = [];
  constructor(
    public dialogRef: MatDialogRef<DialogoFormularioPagadorComponent>,
    @Inject(MAT_DIALOG_DATA) private data: any,
    private translate: TranslateService,
    private builder: FormBuilder,
    private popUpManager: PopUpManager,
    private agoraService: AgoraService,
    private facturacionElectronicaService: facturacionElectronicaMidService,
    private cdr: ChangeDetectorRef 
  ){
    this.accion = data.accion || 'descargar';
    this.crearForm();
    this.suscripciones.push(
      this.dialogRef.backdropClick().subscribe(() => this.dialogRef.close())
    );
    this.cargarNomenclaturasDian();
  }

  ngOnInit() {

    // Configurar observadores para campos de dirección
    const camposDireccion = [
      'tipoVia', 'numeroVia', 'numeroSecundario', 'complementoDireccion',
      'tipoInterior1', 'numeroInterior1', 'tipoInterior2', 'numeroInterior2'
    ];

    camposDireccion.forEach(campo => {
      this.suscripciones.push(
        this.revisionForm.get(campo)?.valueChanges.subscribe(() => {
          if (this.editandoDireccion) {
            this.actualizarDireccionPreview();
          }
        })!
      );
    });

    // Configurar observadores para validación del dígito
    const camposQueAfectanDigito = ['naturaleza', 'tipoDocumento', 'numeroDocumento'];
    camposQueAfectanDigito.forEach(campo => {
      this.suscripciones.push(
        this.revisionForm.get(campo)?.valueChanges.subscribe(() => {
          setTimeout(() => this.actualizarValidacionDigito(), 0);
        })!
      );
    });

    // Detectar modificaciones en el formulario
    this.suscripciones.push(
      this.revisionForm.valueChanges.subscribe(() => {
        this.formularioModificado = this.datosPagadorOriginal ? this.hayModificaciones() : true;
      })
    );

    // Cargar datos del pagador si existen
    this.consultarDatosPagador();
  }

  ngAfterViewInit(): void {
    setTimeout(() => {
      this.cdr.detectChanges();
      // this.dialogRef.updatePosition();
    }, 0);
  }

  /**
   * Continúa con el proceso según la acción seleccionada
   */
  async continuar() {
    if (!this.revisionForm.get('aprobado')?.value) {
      return;
    }
    this.cerrarFlujoExitoso();
  }
  
  ngOnDestroy() {
    // Liberar recursos al destruir el componente
    this.suscripciones.forEach(sub => sub.unsubscribe());
  }

  /**
   * Método para manejar cambio de naturaleza (jurídica/natural)
   */
  onNaturalezaChange(event: MatSelectChange): void {
    this.esJuridica = event.value === 'J';
    this.actualizarValidadoresPorNaturaleza(event.value);
  }

  /**
   * Maneja el inicio de edición de dirección
   */
  iniciarEdicionDireccion(): void {
    this.editandoDireccion = true;
    this.mostrarCamposDireccion = true;
    this.formularioModificado = true;
    
    // Restablecer los campos a valores vacíos para nueva entrada
    this.revisionForm.patchValue({
      tipoVia: '',
      numeroVia: '',
      numeroSecundario: '',
      complementoDireccion: '',
      tipoInterior1: '',
      numeroInterior1: '',
      tipoInterior2: '',
      numeroInterior2: ''
    });
    
    // Limpiar la vista previa
    this.direccionPreview = '';
  }

  /**
   * Carga nomenclaturas DIAN para vías e interiores
   */
  cargarNomenclaturasDian() {
    this.setLoading(true);
    
    this.suscripciones.push(
      this.agoraService.getAdministrativaAmazon('parametro_nomenclatura_dian?limit=110&offset=0')
        .pipe(finalize(() => this.setLoading(false)))
        .subscribe(
          respuesta => {
            const lista: any[] = Array.isArray(respuesta)
              ? respuesta
              : (respuesta?.['Data'] ?? []);

            this.parametros_nomenclatura_dian = lista.map(elemento => ({
              ...elemento,
              Id: elemento.Id ?? elemento.IdNomenclatura,
              // Si el servicio no envía Tipo, se clasifica con el catálogo DIAN de vías
              Tipo: elemento.Tipo ?? (DialogoFormularioPagadorComponent.VIAS_DIAN.has(elemento.Abreviatura) ? 1 : 0)
            }));
            
            // Filtrar vías e interiores
            this.vias = this.parametros_nomenclatura_dian
              .filter(element => element['Tipo'] === 1)
              .map(element => ({
                Abreviatura: element.Abreviatura,
                Nomenclatura: element.Nomenclatura
              }));
              
            this.interior = this.parametros_nomenclatura_dian
              .filter(element => element['Tipo'] === 0)
              .map(element => ({
                Abreviatura: element.Abreviatura,
                Nomenclatura: element.Nomenclatura
              }));
          },
          (error: HttpErrorResponse) => this.manejarError(error, 'formulario_pagador.pagador.nomenclatura_dian')
        )
    );
  }

/**
   * Crea el formulario con validaciones iniciales
   */
  crearForm() {
    this.revisionForm = this.builder.group({
      aprobado: [false, Validators.required],
      naturaleza: ['', Validators.required],
      tipoDocumento: ['', Validators.required],
      numeroDocumento: ['', [Validators.required, Validators.pattern(/^[0-9]{7,14}$/)]],
      primerNombre: ['', Validators.required],
      segundoNombre: [''],
      primerApellido: ['', Validators.required],
      segundoApellido: [''],
      razonSocial: ['', [Validators.required, Validators.maxLength(100)]],
      tipoVia: ['', Validators.required],
      numeroVia: ['', Validators.required],
      numeroSecundario: ['',  Validators.required],
      complementoDireccion: ['', Validators.required],
      telefono: ['', [Validators.required, Validators.pattern(/^[0-9]{7,10}$/)]],
      correo: ['', [Validators.required, Validators.email]],
      digito_verificacion: ['', {
        validators: [
          Validators.required, 
          Validators.pattern(/^[0-9]$/),
          this.validarDigito()
        ],
        updateOn: 'blur'
      }],
      tipoInterior1: [''],
      numeroInterior1: [''],
      tipoInterior2: [''],
      numeroInterior2: [''],
    });
    
    // Observar cambios en naturaleza
    const naturalezaControl = this.revisionForm.get('naturaleza');
    if (naturalezaControl) {
      this.suscripciones.push(
        naturalezaControl.valueChanges.subscribe(value => {
          this.esJuridica = value === 'J';
          this.actualizarValidadoresPorNaturaleza(value);
        })
      );
    }
    
    // Observar cambios en tipo de documento
    const tipoDocumentoControl = this.revisionForm.get('tipoDocumento');
    if (tipoDocumentoControl) {
      this.suscripciones.push(
        tipoDocumentoControl.valueChanges.subscribe(value => {
          const digitoControl = this.revisionForm.get('digito_verificacion');
          if (this.esJuridica && (value === 'N' || value === 'X')) {
            this.mostrarDigitoVerificacion = true;
            digitoControl?.setValidators([
              Validators.required, 
              Validators.pattern(/^[0-9]$/)
            ]);
          } else {
            this.mostrarDigitoVerificacion = false;
            digitoControl?.clearValidators();
          }
          digitoControl?.updateValueAndValidity();
        })
      );
    }
  }


  /**
   * Guarda revisión del pagador
   */
  guardarRevision() {
    if (this.revisionForm.valid) {
      this.popUpManager.showConfirmAlert(this.translate.instant('formulario_pagador.pagador.seguro_pagador')).then(
        ok => {
          if (ok.value) {
            this.guardarDatosPagador().then(() => {
              this.deshabilitarBotonContinuar = false;
              this.editandoDireccion = false;
              this.mostrarCamposDireccion = false;
              
              this.cerrarFlujoExitoso();
            })
          } else {
            this.revisionForm.patchValue({ aprobado: false });
          }
        }
      );
    } else {
      this.popUpManager.showErrorAlert(this.translate.instant('formulario_pagador.GLOBAL.vacio'));
      this.marcarCamposComoTocados(this.revisionForm);
    }
  }

  /**
   * Marca todos los campos como tocados para mostrar errores
   */
  marcarCamposComoTocados(formGroup: FormGroup) {
    Object.keys(formGroup.controls).forEach(field => {
      const control = formGroup.get(field);
      if (control) {
        control.markAsTouched({ onlySelf: true });
        if (control instanceof FormGroup) {
          this.marcarCamposComoTocados(control);
        }
      }
    });
  }

  /**
   * Guarda datos del pagador
   */
  guardarDatosPagador(): Promise<void> {
    return new Promise((resolve, reject) => {
      // Verificar cambios
      if (!this.hayModificaciones() && !this.editandoDireccion) {
        this.popUpManager.showInfoToast(this.translate.instant('formulario_pagador.recibo_pago.no_hay_cambios'));
        resolve();
        return;
      }
      
      this.setLoading(true);
      this.mostrarAlertaCargaGuardado();
      
      // Extraer número de recibo
      const numeroRecibo = Array.isArray(this.data.info_recibo.Comprobante) 
        ? this.data.info_recibo.Comprobante[0] 
        : this.data.info_recibo.Comprobante;
      
      // Actualizar dirección previa desde formulario si se está editando
      if (this.editandoDireccion) {
        this.actualizarDireccionPreview();
      }
      
      // Flujo de guardado según existencia de datos
      if (this.datosPagadorOriginal) {
        // Actualizar registro existente
        this.inactivarRegistro(this.datosPagadorOriginal)
          .then(() => this.crearNuevoRegistro(numeroRecibo))
          .then(() => {
            this.setLoading(false);
            this.cerrarAlertaCarga();
            return this.popUpManager.showSuccessAlert(this.translate.instant('formulario_pagador.recibo_pago.pagador_actualizado'));
          })
          .then(() => {
            resolve();
          })
          .catch(error => {
            if (error instanceof Error && error.message === 'Error al inactivar el registro existente') {
              this.setLoading(false);
              this.cerrarAlertaCarga();
              this.popUpManager.showErrorAlert(this.translate.instant('formulario_pagador.ERROR.inactivar_registro'));
            } else {
              this.manejarError(error, 'formulario_pagador.ERROR.actualizar_pagador');
            }
            reject(error);
          });
      } else {
        // Crear nuevo registro
        this.crearNuevoRegistro(numeroRecibo)
          .then(() => {
            this.setLoading(false);
            this.cerrarAlertaCarga();
            return this.popUpManager.showSuccessAlert(this.translate.instant('formulario_pagador.recibo_pago.pagador_guardado'));
          })
          .then(() => {
            resolve();
          })
          .catch(error => {
            this.manejarError(error, 'formulario_pagador.ERROR.guardar_pagador');
            reject(error);
          });
      }
    });
  }

  
  /**
   * Consulta datos existentes del pagador
   */
  consultarDatosPagador() {
    this.setLoading(true);
    
    this.suscripciones.push(
      this.facturacionElectronicaService.get('tercero_pago/'+this.data.anioRecibo)
        .pipe(finalize(() => this.setLoading(false)))
        .subscribe(
          (response: any) => {
            let entries = [];
            
            // Fix para evitar error TS1109: Expression expected
            if (response && response.Data && response.Data.Entries && response.Data.Entries.Entry) {
              entries = response.Data.Entries.Entry;
            } else if (response && response.Entries && response.Entries.Entry) {
              entries = response.Entries.Entry;
            }
            
            if (Array.isArray(entries) && entries.length > 0) {
              // Filtrar registros activos
              const registrosActivos = entries.filter(
                entry => entry.TERPA_ESTADO_REGISTRO === "A"
              );
              
              if (registrosActivos.length === 0) {
                // Formulario nuevo
                this.datosPagadorOriginal = null;
                this.formularioModificado = false;
                this.deshabilitarBotonContinuar = true;
                this.mostrarCamposDireccion = true;
                this.editandoDireccion = true;
              } else if (registrosActivos.length >= 1) {
                // Edición de registro existente

                this.datosPagador = registrosActivos[0];
                this.cargarDatosEnFormulario();
                this.formularioModificado = false;
                this.deshabilitarBotonContinuar = false;
                this.mostrarCamposDireccion = false;
                this.editandoDireccion = false;
                this.cdr.detectChanges();
              } else {
                // Error:  registros
                this.popUpManager.showErrorAlert(this.translate.instant('formulario_pagador.pagador.error_multiples_registros'));
                this.formularioModificado = false;
              }
            } else {
              // No hay datos existentes, mostrar campos de dirección para edición
              this.mostrarCamposDireccion = true;
              this.editandoDireccion = true;
              this.cdr.detectChanges();
            }
          },
          (error: HttpErrorResponse) => {
            this.manejarError(error, 'formulario_pagador.ERROR.general');
            // En caso de error, mostrar campos de dirección para edición
            this.mostrarCamposDireccion = true;
            this.editandoDireccion = true;
            this.cdr.detectChanges();
          }
        )
    );
  }


  /**
   * Carga datos del pagador en el formulario
   */
  cargarDatosEnFormulario() {
    if (!this.datosPagador) return;
    
    // Guardar copia para comparar después
    this.datosPagadorOriginal = JSON.parse(JSON.stringify(this.datosPagador));
    this.formularioModificado = false;

    try {
      // Determinar si es persona jurídica
      const esJuridica = this.datosPagador.TERPA_NATURALEZA === 'J';
      this.esJuridica = esJuridica;
      
      // Cargar datos básicos
      this.revisionForm.patchValue({
        naturaleza: this.datosPagador.TERPA_NATURALEZA || '',
        tipoDocumento: this.datosPagador.TERPA_TDO_CODVAR || '',
        numeroDocumento: this.datosPagador.TERPA_NRO_DOCUMENTO || '',
        telefono: this.datosPagador.TERPA_TELEFONO || '',
        correo: this.datosPagador.TERPA_EMAIL || ''
      });
      
      // Cargar datos específicos según tipo de persona
      if (esJuridica) {
        this.revisionForm.patchValue({
          razonSocial: this.datosPagador.TERPA_RAZON_SOCIAL || '',
          digito_verificacion: this.datosPagador.TERPA_DIGITO_CHEQUEO || ''
        });
      } else {
        this.revisionForm.patchValue({
          primerNombre: this.datosPagador.TERPA_PRIMER_NOMBRE || '',
          segundoNombre: this.datosPagador.TERPA_SEGUNDO_NOMBRE || '',
          primerApellido: this.datosPagador.TERPA_PRIMER_APELLIDO || '',
          segundoApellido: this.datosPagador.TERPA_SEGUNDO_APELLIDO || ''
        });
      }
      
      // Procesar dirección
      if (this.datosPagador.TERPA_DIRECCION) {
        this.direccionPreview = this.datosPagador.TERPA_DIRECCION;
        // Solo cargamos los valores de dirección en el formulario para tenerlos
        // pero no mostramos los campos hasta que el usuario decida editar
        this.procesarDireccion(this.datosPagador.TERPA_DIRECCION);
      }
      
      // Actualizar validadores
      this.actualizarValidadoresPorNaturaleza(this.datosPagador.TERPA_NATURALEZA);
      this.actualizarValidacionDigito();
      this.cdr.detectChanges();
    } catch (error) {
      this.popUpManager.showErrorToast(this.translate.instant('formulario_pagador.ERROR.cargar_datos'));
    }
  }

  /**
   * Procesa dirección y la separa en componentes
   */
  procesarDireccion(direccionCompleta: string) {    
    if (!direccionCompleta) return;
    
    try {
      const partes = direccionCompleta.split(' ');
      
      // Determinar si hay componentes de interior
      let tipoVia = '';
      let numeroVia = '';
      let numeroSecundario = '';
      let complementoDireccion = '';
      let tipoInterior1 = '';
      let numeroInterior1 = '';
      let tipoInterior2 = '';
      let numeroInterior2 = '';
      
      // Intentar extraer componentes básicos
      if (partes.length >= 1) tipoVia = partes[0];
      if (partes.length >= 2) numeroVia = partes[1];
      
      // Buscar índice del '#' para detectar número secundario
      const indicePound = partes.indexOf('#');
      if (indicePound > 0 && partes.length > indicePound + 1) {
        numeroSecundario = partes[indicePound + 1];
      } else if (partes.length >= 3) {
        // Alternativa si no hay '#' explícito
        numeroSecundario = partes[2];
      }
      
      // Buscar índice del '-' para complemento
      const indiceComplemento = partes.indexOf('-');
      if (indiceComplemento > 0 && partes.length > indiceComplemento + 1) {
        complementoDireccion = partes[indiceComplemento + 1];
      } else if (partes.length >= 4) {
        // Alternativa si no hay '-' explícito
        complementoDireccion = partes[3];
      }
      
      // Buscar componentes de interior (después de posibles comas)
      const direccionCompleta2 = direccionCompleta.split(',');
      
      if (direccionCompleta2.length >= 2) {
        const partesInterior1 = direccionCompleta2[1].trim().split(' ');
        if (partesInterior1.length >= 1) tipoInterior1 = partesInterior1[0];
        if (partesInterior1.length >= 2) numeroInterior1 = partesInterior1[1];
      }
      
      if (direccionCompleta2.length >= 3) {
        const partesInterior2 = direccionCompleta2[2].trim().split(' ');
        if (partesInterior2.length >= 1) tipoInterior2 = partesInterior2[0];
        if (partesInterior2.length >= 2) numeroInterior2 = partesInterior2[1];
      }
      
      // Actualizar formulario con los valores extraídos
      this.revisionForm.patchValue({
        tipoVia,
        numeroVia,
        numeroSecundario,
        complementoDireccion,
        tipoInterior1,
        numeroInterior1,
        tipoInterior2,
        numeroInterior2
      });
    } catch (e) {
      console.error('Error procesando dirección:', e);
      this.popUpManager.showErrorToast(this.translate.instant('formulario_pagador.ERROR.procesar_direccion'));
    }
  }

  /**
   * Actualiza los validadores del formulario según la naturaleza seleccionada
   * @param naturaleza 'N' para natural, 'J' para jurídica
   */
  private actualizarValidadoresPorNaturaleza(naturaleza: string): void {
    const controles = {
      primerNombre: this.revisionForm.get('primerNombre'),
      segundoNombre: this.revisionForm.get('segundoNombre'),
      primerApellido: this.revisionForm.get('primerApellido'),
      segundoApellido: this.revisionForm.get('segundoApellido'),
      razonSocial: this.revisionForm.get('razonSocial'),
      digito_verificacion: this.revisionForm.get('digito_verificacion')
    };
    
    if (naturaleza === 'J') { // Jurídica
      controles.primerNombre?.clearValidators();
      controles.segundoNombre?.clearValidators();
      controles.primerApellido?.clearValidators();
      controles.segundoApellido?.clearValidators();
      controles.razonSocial?.setValidators([Validators.required, Validators.maxLength(100)]);
    } else { // Natural
      controles.primerNombre?.setValidators([Validators.required]);
      controles.primerApellido?.setValidators([Validators.required]);
      controles.razonSocial?.clearValidators();
      controles.digito_verificacion?.clearValidators();
    }

    // Actualizar validez de controles
    Object.values(controles).forEach(control => control?.updateValueAndValidity());
  }

  /**
   * Inactiva un registro existente
   */
  private inactivarRegistro(registro: any): Promise<void> {
    return new Promise((resolve, reject) => {
      const secuencia = parseInt(registro.TERPA_SECUENCIA, 10);
      const añoPago = parseInt(this.data.anioRecibo.split('/')[1]);
      
      // Crear objeto minimalista solo con la información necesaria
      const datosRequest = {
        _puttercero_pago_secuencia: {
          TERPA_SECUENCIA: secuencia,
          TERPA_ANO_PAGO: añoPago,
          TERPA_ESTADO_REGISTRO: "I"
        }
      };
      
      
      // Hacer petición PUT
    this.facturacionElectronicaService.put(`tercero_pago/${secuencia}`, datosRequest).subscribe({
      next: (response: any) => {
        if (response && response.Success) {
          resolve();
        } else {
          reject(new Error('Error al inactivar el registro existente'));
        }
      },
      error: (error: HttpErrorResponse) => {
        reject(error);
      }
    });
  });
  }
  
  /**
   * Crea un nuevo registro de pagador
   */
  private crearNuevoRegistro(numeroRecibo: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const formValues = this.revisionForm.value;
      const añoPago = this.data.anioRecibo.split('/')[1];
      
      // Formatear fecha
      const fechaActual = new Date();
      const fechaFormateada = `${fechaActual.getDate().toString().padStart(2, '0')}/${
        (fechaActual.getMonth() + 1).toString().padStart(2, '0')}/${
        fechaActual.getFullYear()}`;
      
      // Construir dirección
      const direccionFormateada = this.construirDireccionFormateada();
      
      // Crear objeto de datos
      const pagador: any = {
        TERPA_SECUENCIA: parseInt(numeroRecibo, 10),
        TERPA_ANO_PAGO: parseInt(añoPago),
        TERPA_NATURALEZA: formValues.naturaleza,
        TERPA_TDO_CODVAR: formValues.tipoDocumento,
        TERPA_NRO_DOCUMENTO: parseInt(formValues.numeroDocumento, 10),
        TERPA_DIGITO_CHEQUEO: formValues.digito_verificacion ? parseInt(formValues.digito_verificacion, 10) : null,
        TERPA_DIRECCION: direccionFormateada.toUpperCase(),
        TERPA_TELEFONO: parseInt(formValues.telefono, 10),
        TERPA_EMAIL: formValues.correo,
        TERPA_ESTADO_REGISTRO: "A",
        TERPA_FECHA_REGISTRO: fechaFormateada
      };
      
      // Agregar campos específicos según tipo de persona
      if (formValues.naturaleza === 'J') {
        // Jurídica
        pagador['TERPA_RAZON_SOCIAL'] = formValues.razonSocial.toUpperCase();
        pagador['TERPA_PRIMER_APELLIDO'] = null;
        pagador['TERPA_SEGUNDO_APELLIDO'] = null;
        pagador['TERPA_PRIMER_NOMBRE'] = null;
        pagador['TERPA_SEGUNDO_NOMBRE'] = null;
      } else {
        // Natural
        pagador['TERPA_RAZON_SOCIAL'] = null;
        pagador['TERPA_PRIMER_APELLIDO'] = formValues.primerApellido.toUpperCase();
        pagador['TERPA_SEGUNDO_APELLIDO'] = formValues.segundoApellido.toUpperCase() || null;
        pagador['TERPA_PRIMER_NOMBRE'] = formValues.primerNombre.toUpperCase();
        pagador['TERPA_SEGUNDO_NOMBRE'] = formValues.segundoNombre.toUpperCase() || null;
      }
      
      // Crear objeto completo
      const datosRequest = {
        _posttercero_pago: pagador,
        tipo_usuario: this.data.tipo_usuario,
        id_tipo_documento_dueno_recibo: this.data.info_info_persona.TipoIdentificacion.Id,
        tercero_id: this.data.info_info_persona.Id
      };
      
      // Hacer petición POST
      this.facturacionElectronicaService.post('tercero_pago/', datosRequest).subscribe({
        next: (response: any) => {
          if (response && response.Success) {
            resolve();
          } else {
            reject(new Error('Error al crear el nuevo registro'));
          }
        },
        error: (error: HttpErrorResponse) => {
          reject(error);
        }
      });
    });
  }

  /**
   * Validador del dígito de verificación
   */
  validarDigito(): ValidatorFn {
    return (control: AbstractControl): ValidationErrors | null => {
      if (!control || !control.value || !this.revisionForm) {
        return null;
      }
      
      const numeroDocumentoControl = this.revisionForm.get('numeroDocumento');
      const naturalezaControl = this.revisionForm.get('naturaleza');
      const tipoDocumentoControl = this.revisionForm.get('tipoDocumento');
      
      if (!numeroDocumentoControl || !naturalezaControl || !tipoDocumentoControl) {
        return null;
      }
      
      const numeroDocumento = numeroDocumentoControl.value;
      const naturaleza = naturalezaControl.value;
      const tipoDocumento = tipoDocumentoControl.value;
      
      // Solo validar para jurídicas con NIT
      if (naturaleza === 'J' && (tipoDocumento === 'N' || tipoDocumento === 'X') && numeroDocumento) {
        const digitoCalculado = this.calcularDigitoVerificacion(numeroDocumento);
        const digitoIngresado = control.value.toString();
        
        if (digitoIngresado !== digitoCalculado) {
          return { digitoIncorrecto: true };
        }
      }
      
      return null;
    };
  }
  /**
   * Calcula el dígito de verificación para un NIT
   */
  calcularDigitoVerificacion(nit: string): string {
    nit = nit.replace(/[^0-9]/g, '');
    
    const factores = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];
    
    if (nit.length > factores.length) {
      nit = nit.substring(nit.length - factores.length);
    }
    
    let suma = 0;
    
    for (let i = 0; i < nit.length; i++) {
      const posicion = nit.length - 1 - i;
      const digito = parseInt(nit.charAt(posicion), 10);
      suma += digito * factores[i];
    }
    
    const modulo = suma % 11;
    
    return (modulo === 0 || modulo === 1) ? modulo.toString() : (11 - modulo).toString();
  }

   /**
   * Construye dirección formateada para guardado
   */
  construirDireccionFormateada(): string {
    // Si no estamos editando la dirección, usar la dirección previa
    if (!this.editandoDireccion && this.direccionPreview) {
      return this.direccionPreview;
    }
    
    const values = this.revisionForm.value;
    
    const partes = [
      values.tipoVia || '',
      values.numeroVia || '',
      values.numeroSecundario || '',
      values.complementoDireccion || ''
    ];
    
    // Agregar interiores solo si tienen valores
    if (values.tipoInterior1 && values.numeroInterior1) {
      partes.push(values.tipoInterior1, values.numeroInterior1);
    }
    
    if (values.tipoInterior2 && values.numeroInterior2) {
      partes.push(values.tipoInterior2, values.numeroInterior2);
    }

    return partes.filter(parte => parte !== '').join(' ');
  }

  /**
   * Actualiza la vista previa de la dirección
   */
  actualizarDireccionPreview() {
    const form = this.revisionForm;
    const campos = {
      tipoVia: form.get('tipoVia')?.value || '',
      numeroVia: form.get('numeroVia')?.value || '',
      numeroSecundario: form.get('numeroSecundario')?.value || '',
      complemento: form.get('complementoDireccion')?.value || '',
      tipoInterior1: form.get('tipoInterior1')?.value || '',
      numeroInterior1: form.get('numeroInterior1')?.value || '',
      tipoInterior2: form.get('tipoInterior2')?.value || '',
      numeroInterior2: form.get('numeroInterior2')?.value || ''
    };
    
    // Construir dirección principal
    let direccion = '';
    
    if (campos.tipoVia) direccion += campos.tipoVia;
    if (campos.numeroVia) direccion += ' ' + campos.numeroVia;
    if (campos.numeroSecundario) direccion += ' # ' + campos.numeroSecundario;
    if (campos.complemento) direccion += ' - ' + campos.complemento;
    
    // Añadir interiores
    if (campos.tipoInterior1 && campos.numeroInterior1) {
      direccion += ', ' + campos.tipoInterior1 + ' ' + campos.numeroInterior1;
    }
    
    if (campos.tipoInterior2 && campos.numeroInterior2) {
      direccion += ', ' + campos.tipoInterior2 + ' ' + campos.numeroInterior2;
    }
    
    this.direccionPreview = direccion.trim();
  }

  /**
   * Actualiza la validación del dígito de verificación
   */
  private actualizarValidacionDigito(): void {
    const digitoControl = this.revisionForm.get('digito_verificacion');
    const naturaleza = this.revisionForm.get('naturaleza')?.value;
    const tipoDoc = this.revisionForm.get('tipoDocumento')?.value;
    
    digitoControl?.clearValidators();
    
    if (naturaleza === 'J' && (tipoDoc === 'N' || tipoDoc === 'X')) {
      digitoControl?.setValidators([
        Validators.required,
        Validators.pattern(/^[0-9]$/),
        this.validarDigito()
      ]);
    } else {
      digitoControl?.setValidators([]);
    }
    
    digitoControl?.updateValueAndValidity();
  }

  /**
   * Comprueba si hay modificaciones respecto a datos originales
   */
  hayModificaciones(): boolean {
    if (!this.datosPagadorOriginal) {
      return true;
    }
    
    const formValues = this.revisionForm.value;
    
    // Comparar datos básicos
    if (this.normalizar(formValues.naturaleza) !== this.normalizar(this.datosPagadorOriginal.TERPA_NATURALEZA)) return true;
    if (this.normalizar(formValues.tipoDocumento) !== this.normalizar(this.datosPagadorOriginal.TERPA_TDO_CODVAR)) return true;
    if (this.normalizar(formValues.numeroDocumento) !== this.normalizar(this.datosPagadorOriginal.TERPA_NRO_DOCUMENTO)) return true;
    if (this.normalizar(formValues.telefono) !== this.normalizar(this.datosPagadorOriginal.TERPA_TELEFONO)) return true;
    if (this.normalizar(formValues.correo) !== this.normalizar(this.datosPagadorOriginal.TERPA_EMAIL)) return true;
    
    // Comparar según tipo de persona
    if (formValues.naturaleza === 'J') {
      // Jurídica
      if (this.normalizar(formValues.razonSocial) !== this.normalizar(this.datosPagadorOriginal.TERPA_RAZON_SOCIAL)) return true;
      if (this.normalizar(formValues.digito_verificacion) !== this.normalizar(this.datosPagadorOriginal.TERPA_DIGITO_CHEQUEO)) return true;
    } else {
      // Natural
      if (this.normalizar(formValues.primerNombre) !== this.normalizar(this.datosPagadorOriginal.TERPA_PRIMER_NOMBRE)) return true;
      if (this.normalizar(formValues.segundoNombre) !== this.normalizar(this.datosPagadorOriginal.TERPA_SEGUNDO_NOMBRE)) return true;
      if (this.normalizar(formValues.primerApellido) !== this.normalizar(this.datosPagadorOriginal.TERPA_PRIMER_APELLIDO)) return true;
      if (this.normalizar(formValues.segundoApellido) !== this.normalizar(this.datosPagadorOriginal.TERPA_SEGUNDO_APELLIDO)) return true;
    }
    
    // Si estamos editando la dirección, considerar que hay modificaciones
    if (this.editandoDireccion) return true;
    
    // Sin cambios
    return false;
  }

  /**
   * Manejo centralizado de errores
   */
  private manejarError(error: unknown, contexto: string): void {
    this.setLoading(false);
    this.cerrarAlertaCarga();

    const errorHttp = error instanceof HttpErrorResponse ? error : null;
    const status = errorHttp?.status;
    const statusKey = `formulario_pagador.ERROR.${status}`;
    const translatedStatus = status ? this.translate.instant(statusKey) : '';
    const translatedContext = this.translate.instant(contexto);
    const text = translatedStatus && translatedStatus !== statusKey
      ? translatedStatus
      : translatedContext;

    Swal.fire({
      icon: 'error',
      title: status ? String(status) : this.translate.instant('formulario_pagador.ERROR.general'),
      text,
      footer: translatedContext,
      confirmButtonText: this.translate.instant('formulario_pagador.GLOBAL.aceptar'),
    });
  }

  /**
   * Establece el estado de cargando
   * @param state true para mostrar loading, false para ocultarlo
   */
  private setLoading(state: boolean): void {
    this.loading = state;
  }

  private mostrarAlertaCargaGuardado(): void {
    Swal.fire({
      title: this.translate.instant('formulario_pagador.GLOBAL.guardar'),
      allowOutsideClick: false,
      allowEscapeKey: false,
      showConfirmButton: false,
      didOpen: () => {
        Swal.showLoading();
      }
    });
  }

  private cerrarAlertaCarga(): void {
    if (Swal.isVisible()) {
      Swal.close();
    }
  }

  private cerrarFlujoExitoso(): void {
    this.dialogRef.close({
      continuar: true,
      accion: this.accion,
    });
  }


  /**
   * Normaliza valores para comparación
   */
  private normalizar(valor: any): string {
    if (valor === null || valor === undefined || valor === '') {
      return '';
    }
    return String(valor).trim().replace(/\s+/g, ' ');
  }
}
