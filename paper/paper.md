---
title: "Medical Image Analysis with Machine Learning (MEDiml): Strategies for Simpler Radiomics"
tags:
  - Python
  - JavaScript
  - radiomics
  - medical imaging
  - machine learning
  - IBSI
  - oncology
authors:
  - given-names: Mahdi
    surname: Ait Lhaj Loutfi
    affiliation: 1
  - given-names: Simon
    surname: Provost
    affiliation: 1
  - given-names: Elodie
    surname: Gillard
    affiliation: "2, 3"
  - given-names: Moustafa Amine
    surname: Bezzahi
    affiliation: 4
  - given-names: Alexander
    surname: Chum
    affiliation: 1
  - given-names: Ben
    surname: Coull-Neveu
    affiliation: 1
  - given-names: Juan
    surname: Duran
    affiliation: 1
  - given-names: Mariem
    surname: Kallel
    affiliation: 4
  - given-names: Hakima
    surname: Laribi
    affiliation: 4
  - given-names: Olivier
    surname: Lefebvre
    affiliation: 4
  - given-names: Nicolas
    surname: Longchamps
    affiliation: 4
  - given-names: Thanh-Tri
    surname: Nguyen
    affiliation: 1
  - given-names: Steven
    surname: Ravary
    affiliation: 1
  - given-names: Ouael Nedjem Eddine
    surname: Sahbi
    affiliation: 4
  - given-names: Jérémy
    surname: Dana
    affiliation: 5
  - given-names: Martin
    surname: Vallières
    corresponding: true
    affiliation: "1, 4"
affiliations:
  - name: Medical Physics Unit, Department of Oncology, McGill University, Montréal, Canada
    index: 1
    ror: 01pxwe438
  - name: Department of Medical Imaging and Radiation Sciences, Université de Sherbrooke, Sherbrooke, Canada
    index: 2
    ror: 00kybxq39
  - name: Department of Surgery, Division of Neurosurgery, Université de Sherbrooke, Sherbrooke, Canada
    index: 3
    ror: 00kybxq39
  - name: Department of Computer Science, Université de Sherbrooke, Sherbrooke, Canada
    index: 4
    ror: 00kybxq39
  - name: Department of Radiology, Centre de Recherche du Centre Hospitalier de l'Université de Montréal, Montréal, Canada
    index: 5
    ror: 0410a8y51
date: 24 December 2026
bibliography: paper.bib
---

# Summary

Radiomics extracts quantitative features describing the shape, intensity and texture of a region of interest (e.g., a tumor) in medical images such as computed tomography (CT), magnetic resonance imaging (MRI) and positron emission tomography (PET). These features can then train machine learning models that predict clinical outcomes [@lambin_radiomics_2012]. However, large feature sets increase the risk of overfitting and reduce model interpretability, particularly in small datasets [@issue_small_data_22], and building such models often requires programming and machine learning expertise.

We present *MEDiml* (Medical Image analysis with Machine Learning, [www.mediml.app](https://www.mediml.app)), an open-source software available as a Python package (*MEDiml-pkg*) and a desktop application (*MEDiml-app*). It covers the full radiomics workflow: **image processing**, **feature extraction**, **model training** and **performance evaluation**. Furthermore, *MEDiml* follows guidelines from the Image Biomarker Standardisation Initiative (IBSI), an international collaboration that standardizes how radiomic features are calculated [@ibsi_1; @ibsi_2], making results reproducible across studies.

*MEDiml* helps researchers focus on features that matter [@loutfi_complexity_2024]. It groups features into levels of increasing computational complexity (shape and size, intensity, texture, then filtered-image features), trains a model at each level, and uses statistical tests to retain the simplest level with sufficient predictive performance. Simpler models overfit less on small datasets, generalize better and are easier for clinicians to interpret [@overf_radiomics]. Clinical researchers can design experiments without code through the graphical interface, while programmers can use the package directly or export interface workflows as Python code.

# Statement of Need

Radiomic feature values can shift substantially with preprocessing choices, discretization parameters and non-standardized definitions: only a subset of features remains robust under perturbations such as noise, rotation and contour variation [@zwanenburg_assessing_2019]. Although standards such as the IBSI now exist, clinical translation remains poor [@how_to_7; @vulnerabilities_8].

Feature sets can also exceed 10,000 values per scan when image filters are applied [@radiomics_10k_6], while imaging datasets are rarely large enough to support that many features without overfitting [@issue_small_data_22]. The predictive value of each feature family also depends on the clinical context: tumor volume alone carries most of the prognostic signal in lung cancer survival prediction [@vulnerabilities_8], whereas wavelet texture features distinguish lung tissue patterns [@depeursinge_lung_9]. Feature families should therefore be tested systematically rather than combined all at once.

Finally, radiomics relies on interdisciplinary teams of clinical researchers, who understand the medical context, and computer scientists, who implement the analytical workflows. Tools designed for one group rarely meet the needs of the other.

# State of the Field

Existing radiomics tools range from open-source extraction libraries to graphical platforms, and differ in their coverage of the IBSI standards, graphical interaction and predictive modeling (Table \ref{tab:comparison}).

Table: **Comparison of *MEDiml* With Commonly Used Radiomics Tools.** GUI: graphical user interface; +: available; -: unavailable; Partial: incomplete IBSI compliance; N/A: not applicable. \label{tab:comparison}

| **Software** | **Type** | **Language** | **IBSI compliance** | **Own radiomics engine** | **Machine learning integration** | **Local execution** | **Code generation** | **Open-source** |
|:-----------|:---------|:--------|:--------|:----|:----|:----|:----|:-----|
| PyRadiomics [@vangriethuysen_pyradiomics_2017] | Library | Python | Partial | + | - | + | N/A | + |
| 3D Slicer (SlicerRadiomics) [@fedorov_slicer_2012; @vangriethuysen_pyradiomics_2017] | GUI (Plugin) | Python | Via PyRadiomics | - | - | + | - | + |
| QuantImage v2 [@quantimage_v2] | GUI (web) | Python, JavaScript | Via PyRadiomics | - | + | - | - | + |
| MIRP [@zwanenburg_mirp_2024] | Library | Python | IBSI 1 & 2 | + | - | + | N/A | + |
| LIFEx [@nioche_lifex_2018] | GUI (Freeware) | Java | Partial | - | + | + | - | Free / Closed Source |
| CERR [@cerr_20] | Library and GUI | MATLAB | IBSI 1 & 2 | + | Partial | + | - | + |
| MITK [@wolf_mitk_2005] | Library and GUI (desktop app) | C++ | Partial | + | Partial | + | - | + |
| PySERA [@salmanpour_pysera_2026] | Library | Python | IBSI 1 & 2 | + | + | + | N/A | + |
| ***MEDiml*** [@loutfi_complexity_2024] | **Library and GUI (desktop app)** | **Python, JavaScript** | **IBSI 1 & 2** | + | + | + | + | + |

Most of these tools lack predictive modeling or offer it only in part, so users must export features to external software for feature selection, model development or statistical analysis, and none connects graphical and programmatic interfaces through code generation. *MEDiml* combines IBSI compliance, a zero-code interface, a Python package, integrated machine learning and code generation in a single tool.

# Software Design

![**Overview of *MEDiml*.** Block 1: system design of both components and the code-generation link between them. Block 2: analysis workflow. Block 3: modules of each component and the technologies they depend on. Zooming in is recommended.\label{fig:workflow}](figures/Figure_Docs_MEDiml.png){ width=100% }

The graphical interface and the Python package run on the same computational engine rather than being separate products, which keeps analyses consistent and reproducible across interfaces (Figure \ref{fig:workflow}, Block 1).

The default workflow (Figure \ref{fig:workflow}, Block 2) extracts features, removes constant, quasi-constant, and duplicate features, and normalizes features using ComBat [@combat] to reduce batch effects from scanners and acquisition protocols. The False Discovery Avoidance (FDA) method [@fda_21] then selects the smallest subset of non-redundant predictive features, which train models through *PyCaret* [@ali_pycaret_2024]. Feature importance analyses then explain the model's predictions.

*MEDiml-pkg* builds on *NumPy* [@harris_numpy_2020], *Pandas* [@pandas_2020] and *PyCaret*, and implements each workflow stage as an independent module (Figure \ref{fig:workflow}, Block 3):

- ***Wrangling***: loads scans and masks (*DataManager* class) and summarizes intensity distributions to guide the choice of extraction settings.
- ***Processing***: implements the IBSI preprocessing steps, including interpolation, region of interest extraction, re-segmentation, intensity discretization and Standardized Uptake Value computation for PET [@ibsi_1].
- ***Filters***: applies linear filters (mean, Laplacian-of-Gaussian, Laws, Gabor and wavelets) and GPU-accelerated textural filters [@sebastian_glcm_2012; @klockner_pycuda_2012].
- ***Biomarkers***: extracts all IBSI feature families from single scans or whole cohorts (*BatchExtractor* class), in parallel using *Ray* [@moritz_ray_2018].
- ***Learning***: reduces feature sets, trains models at each complexity level with cross-validation [@arlot_cv_2010] or bootstrapping, compares levels with DeLong's [@delong_1988; @delong_24], Wilcoxon [@wilcoxon_1945] and corrected t-tests [@nadeau_bengio_2003], and explains models with Explanation Trees that trace predictions back to individual features. The optimal pipeline is then retrained on the full learning set and evaluated on an optional holdout set.

![**A. The *MEDiml-app* Learning Module**, a visual workspace for configuring, running and analyzing machine learning experiments. **B. Generated Jupyter Notebook [@kluyver_jupyter_2016]** containing the Python code of a graphically configured pipeline.\label{fig:mediml_depiction}](figures/MEDiml_Interface_and_Code_Generation.png){ width=100% }

*MEDiml-app* is a zero-code desktop application built with Electron [@electron], in which every action calls the same package methods (Figure \ref{fig:mediml_depiction}A). Its drag-and-drop editor, built with React Flow [@reactflow], uses three concepts. A **node** is a configurable processing step (e.g., data loading or model training), a **pipeline** is a sequence of connected nodes, and a **scene** groups pipelines to run, compare, save and share. Four modules follow the stages of a radiomics study: *Single-Scan Extraction* tests settings on one image, *DataManager* registers and explores a dataset, *BatchExtractor* extracts features across a cohort, and *Learning* trains, compares and analyzes models across complexity levels. The reference manual details the full architecture [@mediml_ref_manual].

## Code Generation

Because both interfaces share one engine, graphical and programmatic workflows are equivalent. Users can export any **pipeline**, including its settings, models and results, as an executable Jupyter Notebook, with each **node** converted into code (Figure \ref{fig:mediml_depiction}B). Clinical researchers can thus share analyses that computer scientists can inspect, extend and rerun.

# Research Impact Statement

*MEDiml* handled image processing, feature extraction, modeling and analysis in two radiomics studies [@loutfi_complexity_2024; @teodora]. In the first, it analyzed five cancer imaging datasets (2,104 scans) and identified, for each task, the simplest complexity level achieving optimal predictive performance (Table \ref{tab:results}).

Table: ***MEDiml*'s Radiomics Analysis Results.** AUC: area under the receiver operating characteristic curve [@fawcett_roc_2006]; IDH1: isocitrate dehydrogenase 1; CECT: contrast-enhanced CT. \label{tab:results}

| **Cohort** | **Clinical Endpoint** | **AUC [Confidence Interval]** | **Sensitivity** | **Specificity** | **Optimal Feature Type** |
|:--------------|:--------------|:-----------|:------|:------|:-----------|
| Non-small cell lung cancer (NSCLC) | Histological subtype | 0.76 [0.71, 0.80] | 0.73 | 0.71 | Intensity features |
| Low-grade glioma | IDH1 mutation | 0.68 [0.60, 0.75] | 0.68 | 0.69 | Morphological features |
| Meningioma | Pathological tumor grade | 0.65 [0.59, 0.72] | 0.64 | 0.62 | Morphological features |
| Renal cell carcinoma (RCC) - CECT | Subtype discrimination | 0.82 [0.76, 0.88] | 0.77 | 0.78 | Intensity features |
| Renal cell carcinoma - MRI | Subtype discrimination | 0.72 [0.68, 0.77] | 0.71 | 0.65 | Texture features |

For example, in MRI-based RCC subtype classification, texture features were the optimal complexity level (Figure \ref{fig:importance_tree}A), and the Explanation Tree traced their contribution down to individual features (Figure \ref{fig:importance_tree}B).

![**Complexity-level Analysis of Renal Cell Carcinoma Subtype Classification From T2-weighted MRI.** **A.** Mean test AUC, sensitivity and specificity per complexity level, from simplest (left) to most complex (right), with *DeLong*'s p-values between levels (green: significant improvement, p < 0.05). Texture features were retained, as no more complex level performed significantly better. **B.** Explanation Tree tracing feature importance from the image to texture families and individual features; line thickness reflects importance; the orange path leads to the most important feature.\label{fig:importance_tree}](figures/Heatmap_and_Importance_Tree.png){ width=100% }

*MEDiml* began as a tool for its core developer's research and now serves interdisciplinary teams; as of December 2026, the package has over 14,000 downloads from PyPI. All resources are available at <https://mediml.app>. *MEDiml* is maintained by the [MEDomicsLab research group](https://www.medomicslab.com) at McGill University.

# AI Usage Disclosure

Generative AI tools were used minimally during the development of *MEDiml*, mainly to help diagnose difficult bugs and suggest minor design improvements. The developers reviewed, tested and integrated all AI-suggested code, and the authors designed the architecture, algorithms and methods. Claude Opus 5.5 (Anthropic) converted this manuscript from LaTeX to the JOSS Markdown format. The authors reviewed all AI-assisted content and take full responsibility for the software and this paper.

# Acknowledgments

We thank Guillaume Blain, Sarah Denis and Andréanne Allaire for their contributions to *MEDiml*'s user interface; Corentin Gauthier, Clarisse Cheng and Anthonin Falk for their contributions to the package; and Martin Lepage for co-supervising a significant portion of this work [@loutfi_complexity_2024]. Martin Vallières acknowledges the support of Unité de soutien au Système de Santé Apprenant (SSA) Québec.

# References

